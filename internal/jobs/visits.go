package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/parquet-go/parquet-go"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/mobility"
)

type VisitJob struct {
	Input Source
	Rules configs.MobilityRules
	// Optional downstream consumer of the same filtered Clean stream.
	Observe func(v1.CleanPosition) error
}

// Run replays one as-of snapshot from the start of the committed release.
// No prefix scans: abandoned attempts must never influence a decision.
func (j VisitJob) Run(ctx context.Context, key, date string) (mobility.Snapshot, error) {
	var empty mobility.Snapshot
	if !v1.ValidObjectKey(key) || !strings.HasPrefix(key, "control/") || !strings.HasSuffix(key, "/clean.json") {
		return empty, ErrInvalid
	}
	data, err := readControl(ctx, j.Input, key)
	if err != nil {
		return empty, err
	}
	var m v1.CleanManifest
	if json.Unmarshal(data, &m, json.RejectUnknownMembers(true)) != nil || m.ValidateRequest() != nil ||
		m.ManifestKey() != key || m.RulesVersion != j.Rules.Version || m.ValidatePartitions() != nil ||
		date < m.FromLocalDate || date >= m.UntilLocalDate {
		return empty, ErrInvalid
	}
	loc, err := time.LoadLocation(j.Rules.Timezone)
	if err != nil {
		return empty, ErrInvalid
	}
	day, err := mobility.LocalDay(date, loc)
	if err != nil {
		return empty, ErrInvalid
	}
	history, err := mobility.NewHistory(day, j.Rules)
	if err != nil {
		return empty, err
	}
	lastDate := day.End.UTC().Add(-time.Millisecond).Format(time.DateOnly)
	for _, p := range m.Partitions {
		if p.EventDate > lastDate {
			break
		}
		if err := ScanClean(ctx, j.Input, p, func(row v1.CleanPosition) error {
			if err := history.Observe(row); err != nil {
				return err
			}
			if j.Observe != nil && history.Visible(row) {
				return j.Observe(row)
			}
			return nil
		}); err != nil {
			return empty, fmt.Errorf("read Clean partition %s: %w", p.EventDate, err)
		}
	}
	if err := ctx.Err(); err != nil {
		return empty, err
	}
	return history.Snapshot(), nil
}

// ScanClean streams one verified partition. Parquet needs random access. Stage and verify one UTC partition at a time
// for both streaming S3 bodies and local inputs.
func ScanClean(ctx context.Context, input Source, p v1.CleanPartition, observe func(v1.CleanPosition) error) error {
	body, err := input.Open(ctx, p.Key)
	if err != nil {
		return err
	}
	defer body.Close()
	tmp, err := os.CreateTemp("", "sentinel-positions-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(tmp, hash), body)
	if err != nil {
		return err
	}
	if hex.EncodeToString(hash.Sum(nil)) != p.SHA256 {
		return ErrInvalid
	}
	file, err := parquet.OpenFile(tmp, size)
	if err != nil || file.NumRows() != p.Rows || !parquet.EqualNodes(file.Schema(), parquet.SchemaOf(v1.CleanPosition{})) {
		return ErrInvalid
	}
	reader := parquet.NewGenericReader[v1.CleanPosition](file)
	defer reader.Close()
	rows := make([]v1.CleanPosition, 4096)
	start, _ := time.Parse(time.DateOnly, p.EventDate) // checked by ValidatePartitions
	from, until := start.UnixMilli(), start.AddDate(0, 0, 1).UnixMilli()
	var count int64
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := reader.Read(rows)
		for _, row := range rows[:n] {
			if row.MeasuredMS < from || row.MeasuredMS >= until {
				return ErrInvalid
			}
			if err := observe(row); err != nil {
				return err
			}
		}
		count += int64(n)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		if n == 0 {
			return io.ErrNoProgress
		}
	}
	if count != p.Rows {
		return ErrIncomplete
	}
	return nil
}
