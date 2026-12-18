package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/telemetry"
)

var (
	ErrInvalid    = errors.New("INVALID")
	ErrIncomplete = errors.New("INCOMPLETE")
	ErrConflict   = errors.New("CONFLICT")
)

type Source interface {
	Open(context.Context, string) (io.ReadCloser, error)
}

type Destination interface {
	// Create must fail if the key already exists.
	Create(context.Context, string, io.ReadSeeker) error
}

type CleanJob struct {
	Input  Source
	Output Destination
	Rules  configs.CleanRules
	Shards int
}

func readControl(ctx context.Context, in Source, key string) ([]byte, error) {
	f, err := in.Open(ctx, key)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	limit := int64(16 << 20)
	if key == v1.EntityKey {
		limit = 256 << 20
	}
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if int64(len(data)) > limit {
		return nil, ErrInvalid
	}
	return data, err
}

func createJSON(ctx context.Context, dst Destination, key string, result any) error {
	data, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return dst.Create(ctx, key, bytes.NewReader(data))
}

// Registry binds device assignments to the frozen telemetry input.
func Registry(ctx context.Context, src Source, m v1.InputManifest) (map[string]v1.Device, error) {
	if m.EntitiesSHA256 == "" {
		return nil, nil
	}
	raw, err := readControl(ctx, src, v1.EntityKey)
	if err != nil {
		return nil, err
	}
	if fmt.Sprintf("%x", sha256.Sum256(raw)) != m.EntitiesSHA256 {
		return nil, ErrInvalid
	}
	return v1.DecodeDevices(raw)
}

func (j CleanJob) prepare(ctx context.Context, jobKey string) (v1.CleanManifest, v1.InputManifest, error) {
	var result v1.CleanManifest
	if j.Shards < 1 || j.Shards > 256 || !v1.ValidObjectKey(jobKey) || !strings.HasPrefix(jobKey, "control/") {
		return result, v1.InputManifest{}, ErrInvalid
	}
	data, err := readControl(ctx, j.Input, jobKey)
	if err != nil {
		return result, v1.InputManifest{}, err
	}
	req, err := v1.DecodeCleanRequest(data)
	if err != nil || req.RulesVersion != j.Rules.Version {
		return result, v1.InputManifest{}, ErrInvalid
	}
	result.CleanRequest = req
	data, err = readControl(ctx, j.Input, req.InputManifest)
	if err != nil {
		return result, v1.InputManifest{}, err
	}
	m, err := v1.DecodeManifest(data)
	if err != nil || m.RunID != req.RunID || m.Timezone != j.Rules.Timezone {
		return result, v1.InputManifest{}, ErrInvalid
	}
	result.InputSHA256 = fmt.Sprintf("%x", sha256.Sum256(data))
	return result, m, nil
}

// Committed reopens an accepted S3 result for a catalog-only retry.
func (j CleanJob) Committed(ctx context.Context, jobKey string) (v1.CleanManifest, error) {
	want, _, err := j.prepare(ctx, jobKey)
	if err != nil {
		return want, err
	}
	data, err := readControl(ctx, j.Input, want.ManifestKey())
	if err != nil {
		return want, err
	}
	var got v1.CleanManifest
	if err := json.Unmarshal(data, &got, json.RejectUnknownMembers(true)); err != nil || got.CleanRequest != want.CleanRequest || got.InputSHA256 != want.InputSHA256 || got.ValidatePartitions() != nil {
		return want, ErrInvalid
	}
	return got, nil
}

// Run commits exactly one stage manifest per release. An abandoned attempt
// is never read by subsequent attempts or by consumers of the manifest.
func (j CleanJob) Run(ctx context.Context, jobKey string) (v1.CleanManifest, error) {
	result, m, err := j.prepare(ctx, jobKey)
	if err != nil {
		return result, err
	}
	registry, err := Registry(ctx, j.Input, m)
	if err != nil {
		return result, err
	}
	req := result.CleanRequest
	loc, err := time.LoadLocation(m.Timezone)
	if err != nil {
		return result, err
	}
	start, err := time.ParseInLocation(time.DateOnly, req.FromLocalDate, loc)
	if err != nil {
		return result, ErrInvalid
	}
	end, err := time.ParseInLocation(time.DateOnly, req.UntilLocalDate, loc)
	if err != nil {
		return result, ErrInvalid
	}

	dir, err := os.MkdirTemp("", "sentinel-clean-*")
	if err != nil {
		return result, err
	}
	defer os.RemoveAll(dir)
	scratch := spool{dir: dir, pending: make(map[fragment][]sample), chunks: make(map[fragment][]string)}
	for i, obj := range m.Objects {
		if err := j.ingest(ctx, &scratch, &result, obj, i, start.UnixMilli(), end.UnixMilli()); err != nil {
			return result, fmt.Errorf("object %d: %w", i, err)
		}
	}
	if err := scratch.flush(); err != nil {
		return result, err
	}
	ids := slices.SortedFunc(maps.Keys(scratch.chunks), compareFragment)
	state := progress{last: make(map[string]int64), counts: make(map[string]int64), result: &result}
	for len(ids) > 0 {
		n := 1
		for n < len(ids) && ids[n].day == ids[0].day {
			n++
		}
		part, err := j.writeDay(ctx, &scratch, &state, ids[:n])
		if err != nil {
			return result, err
		}
		result.Partitions = append(result.Partitions, part)
		ids = ids[n:]
	}
	if registry != nil {
		for id := range state.counts {
			if _, ok := registry[id]; !ok {
				return result, ErrInvalid
			}
		}
	}
	for _, e := range m.Expected {
		if state.counts[e.PhoneID] != e.UniquePositions {
			return result, ErrIncomplete
		}
	}
	if result.CleanRows == 0 || result.CleanRows+result.Duplicates != result.RawRows {
		return result, ErrIncomplete
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	return result, createJSON(ctx, j.Output, result.ManifestKey(), result)
}

func (j CleanJob) ingest(ctx context.Context, s *spool, result *v1.CleanManifest, obj v1.RawObject, index int, start, end int64) error {
	f, err := j.Input.Open(ctx, obj.Key)
	if err != nil {
		return err
	}
	defer f.Close()
	hash := sha256.New()
	line := 0
	err = telemetry.ReadRaw(io.TeeReader(f, hash), func(p v1.Position) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if p.MeasuredMS > obj.AvailableMS || p.MeasuredMS < start || p.MeasuredMS >= end {
			return ErrInvalid
		}
		line++
		result.RawRows++
		return s.add(group(p, j.Shards), sample{
			Position: p, AvailableMS: obj.AvailableMS,
			RecordRef: v1.RecordRef{Object: index, Line: line},
		})
	})
	if errors.Is(err, telemetry.ErrInvalid) {
		return fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	if err != nil {
		return err
	}
	if !strings.EqualFold(hex.EncodeToString(hash.Sum(nil)), obj.SHA256) {
		return fmt.Errorf("%w: sha256 mismatch", ErrInvalid)
	}
	return nil
}
