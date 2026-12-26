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
	if ref := m.CorrectionOf; ref != nil {
		original, err := readControl(ctx, j.Input, ref.Manifest)
		if err != nil {
			return result, m, err
		}
		parent, err := v1.DecodeManifest(original)
		if err != nil || parent.RunID != m.RunID || parent.Timezone != m.Timezone || ref.Manifest == req.InputManifest || !strings.EqualFold(fmt.Sprintf("%x", sha256.Sum256(original)), ref.SHA256) {
			return result, m, ErrInvalid
		}
		previous := make(map[string]v1.RawObject)
		for _, o := range parent.Objects {
			previous[o.Key] = o
		}
		for _, o := range m.Objects {
			if old, ok := previous[o.Key]; ok && (old.AvailableMS != o.AvailableMS || !strings.EqualFold(old.SHA256, o.SHA256)) {
				return result, m, ErrInvalid
			}
		}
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
	return j.committed(ctx, want, false)
}

// RunForCatalog keeps direct Batch submissions bound to the requested attempt.
func (j CleanJob) RunForCatalog(ctx context.Context, jobKey string) (v1.CleanManifest, error) {
	want, input, err := j.prepare(ctx, jobKey)
	if err != nil {
		return want, err
	}
	result, err := j.run(ctx, want, input, false)
	if class, _ := Classify(err); class != OtherFailure {
		return result, err
	}
	// A previous attempt may have committed before Glue registration failed.
	if saved, check := j.committed(ctx, want, false); check == nil {
		return saved, nil
	}
	return result, err
}

// Resume runs in a shared store. Only the physical attempt may differ on replay.
func (j CleanJob) Resume(ctx context.Context, jobKey, attempt string, exists func(context.Context, string) (bool, error)) (v1.CleanManifest, error) {
	want, input, err := j.prepare(ctx, jobKey)
	if err != nil {
		return want, err
	}
	found, err := exists(ctx, want.ManifestKey())
	if err != nil {
		return want, err
	}
	if found {
		if _, err := Registry(ctx, j.Input, input); err != nil {
			return want, err
		}
		return j.committed(ctx, want, true)
	}
	want.AttemptID = attempt
	if want.ValidateRequest() != nil {
		return want, ErrInvalid
	}
	return j.run(ctx, want, input, true)
}

func (j CleanJob) committed(ctx context.Context, want v1.CleanManifest, resume bool) (v1.CleanManifest, error) {
	data, err := readControl(ctx, j.Input, want.ManifestKey())
	if err != nil {
		return want, err
	}
	var got v1.CleanManifest
	if err := json.Unmarshal(data, &got, json.RejectUnknownMembers(true)); err != nil || got.ValidateRequest() != nil {
		return want, ErrInvalid
	}
	if resume {
		want.AttemptID = got.AttemptID
	}
	if got.CleanRequest != want.CleanRequest || got.InputSHA256 != want.InputSHA256 || got.ValidatePartitions() != nil {
		return want, ErrInvalid
	}
	if resume {
		for _, part := range got.Partitions {
			if err := ScanClean(ctx, j.Input, part, func(v1.CleanPosition) error { return nil }); err != nil {
				return want, err
			}
		}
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
	return j.run(ctx, result, m, false)
}

func (j CleanJob) run(ctx context.Context, result v1.CleanManifest, m v1.InputManifest, resume bool) (v1.CleanManifest, error) {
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
	window := rawWindow{start.UnixMilli(), end.UnixMilli(), m.Source == "mqtt" && strings.HasPrefix(req.InputManifest, frozen)}
	for i, obj := range m.Objects {
		if err := j.ingest(ctx, &scratch, &result, obj, i, window); err != nil {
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
	if result.ValidatePartitions() != nil {
		return result, ErrIncomplete
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	err = createJSON(ctx, j.Output, result.ManifestKey(), result)
	if err != nil && resume {
		// The conditional write may have succeeded, or another attempt won.
		if saved, check := j.committed(ctx, result, true); check == nil {
			return saved, nil
		} else if errors.Is(check, ErrInvalid) {
			return result, ErrConflict
		}
	}
	return result, err
}

type rawWindow struct {
	start, end int64
	clip       bool
}

func (w rawWindow) scan(ctx context.Context, src Source, obj v1.RawObject, consume func(v1.Position, int, bool) error) (string, error) {
	f, err := src.Open(ctx, obj.Key)
	if err != nil {
		return "", err
	}
	defer f.Close()
	hash := sha256.New()
	err = telemetry.ScanRaw(io.TeeReader(f, hash), func(p v1.Position, line int, invalid error) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if invalid != nil {
			return consume(p, line, false)
		}
		if p.MeasuredMS > obj.AvailableMS {
			return ErrInvalid
		}
		if p.MeasuredMS < w.start || p.MeasuredMS >= w.end {
			if w.clip {
				return nil
			}
			return ErrInvalid
		}
		return consume(p, line, true)
	})
	if errors.Is(err, telemetry.ErrInvalid) {
		return "", fmt.Errorf("%w: %w", ErrInvalid, err)
	}
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func (j CleanJob) ingest(ctx context.Context, s *spool, result *v1.CleanManifest, obj v1.RawObject, index int, window rawWindow) error {
	var rejected []v1.RecordRef
	flush := func() error {
		key := fmt.Sprintf("control/%s/%s/%s/validation/%d-%d/quarantine.json", result.RunID, result.ReleaseID, result.AttemptID, index, rejected[0].Line)
		err := j.quarantine(ctx, result, key, "INVALID_POSITION", rejected)
		rejected = rejected[:0]
		return err
	}
	digest, err := window.scan(ctx, j.Input, obj, func(p v1.Position, line int, valid bool) error {
		result.RawRows++
		if !valid {
			result.Rejected++
			rejected = append(rejected, v1.RecordRef{Object: index, Line: line})
			if len(rejected) == 4096 {
				return flush()
			}
			return nil
		}
		return s.add(group(p, j.Shards), sample{
			Position: p, AvailableMS: obj.AvailableMS,
			RecordRef: v1.RecordRef{Object: index, Line: line},
		})
	})
	if err != nil {
		return err
	}
	if !strings.EqualFold(digest, obj.SHA256) {
		return fmt.Errorf("%w: sha256 mismatch", ErrInvalid)
	}
	if len(rejected) > 0 {
		return flush()
	}
	return nil
}
