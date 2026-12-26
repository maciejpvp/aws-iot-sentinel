package jobs

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"slices"
	"time"

	"github.com/parquet-go/parquet-go"
	"github.com/parquet-go/parquet-go/compress/zstd"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/telemetry"
)

func compareFragment(a, b fragment) int {
	return cmp.Or(cmp.Compare(a.day, b.day), cmp.Compare(a.shard, b.shard))
}

type progress struct {
	last, counts map[string]int64
	result       *v1.CleanManifest
}

func (j CleanJob) writeDay(ctx context.Context, s *spool, state *progress, ids []fragment) (v1.CleanPartition, error) {
	m := state.result
	day := time.Unix(ids[0].day*86400, 0).UTC().Format(time.DateOnly)
	part := v1.CleanPartition{EventDate: day, Key: m.PartitionKey(day)}
	f, err := os.CreateTemp(s.dir, "clean-*")
	if err != nil {
		return part, err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	hash := sha256.New()
	w := parquet.NewGenericWriter[v1.CleanPosition](io.MultiWriter(f, hash),
		parquet.Compression(&zstd.Codec{}), parquet.MaxRowsPerRowGroup(65536))
	for _, id := range ids {
		if err := ctx.Err(); err != nil {
			return part, err
		}
		rows, err := s.read(id)
		if err != nil {
			return part, err
		}
		clean, err := j.reduce(ctx, state, rows)
		if err != nil {
			return part, err
		}
		n, err := w.Write(clean)
		if err != nil {
			return part, err
		}
		if n != len(clean) {
			return part, io.ErrShortWrite
		}
		part.Rows += int64(n)
	}
	if err := w.Close(); err != nil {
		return part, err
	}
	part.SHA256 = hex.EncodeToString(hash.Sum(nil))
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return part, err
	}
	if err := j.Output.Create(ctx, part.Key, f); err != nil {
		return part, err
	}
	m.CleanRows += part.Rows
	return part, nil
}

// Sorting by availability breaks ties independently of object and row order.
func (j CleanJob) reduce(ctx context.Context, state *progress, rows []sample) ([]v1.CleanPosition, error) {
	slices.SortFunc(rows, func(a, b sample) int {
		return cmp.Or(
			cmp.Compare(a.PhoneID, b.PhoneID),
			cmp.Compare(a.MeasuredMS, b.MeasuredMS),
			cmp.Compare(a.AvailableMS, b.AvailableMS),
		)
	})
	clean := make([]v1.CleanPosition, 0, len(rows))
	for i, p := range rows {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if i > 0 && rows[i-1].PhoneID == p.PhoneID && rows[i-1].MeasuredMS == p.MeasuredMS {
			if rows[i-1].Position != p.Position {
				return nil, j.conflict(ctx, state.result, rows[i-1].RecordRef, p.RecordRef)
			}
			state.result.Duplicates++
			continue
		}
		row := telemetry.Normalize(p.Position, p.AvailableMS, state.last[p.PhoneID], j.Rules)
		state.last[p.PhoneID] = p.MeasuredMS
		state.counts[p.PhoneID]++
		if row.QualityFlag == "LOW_ACCURACY" {
			state.result.LowAccuracy++
		}
		clean = append(clean, row)
	}
	return clean, nil
}

// Keep references only. The immutable input manifest locates both records.
func (j CleanJob) conflict(ctx context.Context, m *v1.CleanManifest, a, b v1.RecordRef) error {
	key := fmt.Sprintf("control/%s/%s/%s/quarantine.json", m.RunID, m.ReleaseID, m.AttemptID)
	if err := j.quarantine(ctx, m, key, "CONFLICT", []v1.RecordRef{a, b}); err != nil {
		return fmt.Errorf("%w: quarantine: %w", ErrConflict, err)
	}
	return ErrConflict
}

func (j CleanJob) quarantine(ctx context.Context, m *v1.CleanManifest, key, reason string, records []v1.RecordRef) error {
	return createJSON(ctx, j.Output, key, v1.Quarantine{SchemaVersion: 1, InputSHA256: m.InputSHA256, Reason: reason, Records: records})
}
