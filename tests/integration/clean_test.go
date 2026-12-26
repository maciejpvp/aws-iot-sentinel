package integration_test

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/parquet-go/parquet-go"
	"github.com/parquet-go/parquet-go/format"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

const duplicateJob = "control/r01/duplicate-job.json"

func files(t *testing.T, dir string) adapters.Files {
	t.Helper()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	return adapters.Files{Root: root}
}

func read(t *testing.T, ctx context.Context, store jobs.Source, key string) []byte {
	t.Helper()
	f, err := store.Open(ctx, key)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	data, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestFiles(t *testing.T) {
	checkStorage(t, t.Context(), files(t, t.TempDir()), func(err error) bool { return errors.Is(err, fs.ErrNotExist) })
}

// Run the very same fixtures, worker and assertions on files and S3.
func checkStorage(t *testing.T, ctx context.Context, store interface {
	jobs.Source
	jobs.Destination
}, missing func(error) bool) {
	src := files(t, "../../testdata")
	upload := func(key string) {
		t.Helper()
		if err := store.Create(ctx, key, bytes.NewReader(read(t, ctx, src, key))); err != nil {
			t.Fatal(err)
		}
	}
	assertMissing := func(key string) {
		t.Helper()
		f, err := store.Open(ctx, key)
		if err == nil {
			f.Close()
		}
		if !missing(err) {
			t.Fatalf("expected missing object, got %v", err)
		}
	}
	job := jobs.CleanJob{Input: store, Output: store, Rules: configs.Baseline(), Shards: 4}
	for _, name := range []string{"duplicate", "conflict"} {
		jobKey := "control/r01/" + name + "-job.json"
		inputKey := "control/r01/" + name + ".json"
		upload(jobKey)
		upload(inputKey)
		data := read(t, ctx, src, inputKey)
		input, err := v1.DecodeManifest(data)
		if err != nil {
			t.Fatal(err)
		}
		if name == "duplicate" {
			upload(input.Objects[0].Key)
			assertMissing(input.Objects[1].Key)
			if _, err := job.Run(ctx, jobKey); err == nil {
				t.Fatal("missing Raw object accepted")
			}
			assertMissing("control/r01/duplicate/clean.json")
		}
		upload(input.Objects[1].Key)
		result, err := job.Run(ctx, jobKey)
		if name == "conflict" {
			if !errors.Is(err, jobs.ErrConflict) {
				t.Fatalf("expected conflict, got %v", err)
			}
			assertMissing("control/r01/conflict/clean.json")
			if _, err := job.Committed(ctx, jobKey); err == nil {
				t.Fatal("accepted a failed attempt for registration")
			}
			var conflict v1.Conflict
			quarantined := read(t, ctx, store, "control/r01/conflict/a01/quarantine.json")
			want := []v1.RecordRef{{Object: 0, Line: 3}, {Object: 1, Line: 1}}
			if err := json.Unmarshal(quarantined, &conflict); err != nil || conflict.SchemaVersion != 1 || conflict.Reason != "CONFLICT" ||
				conflict.InputSHA256 != result.InputSHA256 || !slices.Equal(conflict.Records, want) {
				t.Fatal("wrong quarantine references")
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if result.RawRows != 4 || result.CleanRows != 3 || result.Duplicates != 1 || result.LowAccuracy != 0 ||
			len(result.Partitions) != 1 || result.InputSHA256 != fmt.Sprintf("%x", sha256.Sum256(data)) {
			t.Fatal("incorrect report")
		}
		key := "control/r01/duplicate/clean.json"
		saved := read(t, ctx, store, key)
		committed, err := job.Committed(ctx, jobKey)
		if err != nil || !reflect.DeepEqual(committed, result) {
			t.Fatal("cannot recover committed attempt for Glue registration")
		}
		other := committed.CleanRequest
		other.AttemptID = "a02"
		otherJob, err := json.Marshal(other)
		if err != nil {
			t.Fatal(err)
		}
		const retryKey = "control/r01/retry-job.json"
		if err := store.Create(ctx, retryKey, bytes.NewReader(otherJob)); err != nil {
			t.Fatal(err)
		}
		if _, err := job.Committed(ctx, retryKey); !errors.Is(err, jobs.ErrInvalid) {
			t.Fatal("accepted a different attempt for registration")
		}
		var report v1.CleanManifest
		if err := json.Unmarshal(saved, &report, json.RejectUnknownMembers(true)); err != nil || !reflect.DeepEqual(result, report) {
			t.Fatal("incorrect committed manifest")
		}
		p := report.Partitions[0]
		const expectedKey = "clean/positions/v1/run_id=r01/release_id=duplicate/attempt_id=a01/event_date=2026-03-02/part-00000.parquet"
		if p.Key != expectedKey || p.EventDate != "2026-03-02" || p.Rows != 3 {
			t.Fatal("wrong partition")
		}
		rows := readPart(t, ctx, store, p)
		for i, r := range rows {
			if r.PhoneID != "p017" || r.MeasuredMS != 1772452770000+int64(i)*15000 ||
				r.AvailableMS != 1772521200000 || r.AccuracyM != 10 || r.QualityFlag != "OK" {
				t.Fatal("wrong observation")
			}
			if i == 0 && r.GapS != nil || i > 0 && (r.GapS == nil || *r.GapS != 15) {
				t.Fatal("wrong gap")
			}
		}
		if math.Hypot(rows[1].XM, rows[1].YM) > 1e-6 ||
			math.Abs(rows[2].YM-39.98) > 0.02 || math.Abs(rows[2].XM) > 0.001 || math.Abs(rows[0].XM-2.45) > 0.01 {
			t.Fatal("unexpected WGS84 projection")
		}
		if err := store.Create(ctx, key, bytes.NewReader([]byte("replacement"))); err == nil || !bytes.Equal(saved, read(t, ctx, store, key)) {
			t.Fatal("overwrote a committed manifest")
		}
	}
}

func readPart(t *testing.T, ctx context.Context, store jobs.Source, p v1.CleanPartition) []v1.CleanPosition {
	t.Helper()
	data := read(t, ctx, store, p.Key)
	if fmt.Sprintf("%x", sha256.Sum256(data)) != p.SHA256 {
		t.Fatal("partition checksum mismatch")
	}
	f, err := parquet.OpenFile(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	var spec struct {
		Tables map[string]struct {
			Columns []struct {
				Name     string `json:"name"`
				Type     string `json:"type"`
				Nullable bool   `json:"nullable"`
			} `json:"columns"`
		} `json:"tables"`
	}
	schema, err := os.ReadFile("../../contracts/v1/tables.json")
	if err != nil || json.Unmarshal(schema, &spec) != nil {
		t.Fatal("cannot read schema")
	}
	columns := spec.Tables["clean.positions"].Columns
	fields := f.Schema().Fields()
	if len(fields) != len(columns) || f.NumRows() != p.Rows {
		t.Fatal("invalid Parquet shape")
	}
	types := map[string]string{"bigint": "INT(64,true)", "string": "STRING", "double": "DOUBLE"}
	for i, c := range columns {
		field := fields[i]
		if field.Name() != c.Name || field.Optional() != c.Nullable || field.Type().String() != types[c.Type] {
			t.Fatalf("invalid Parquet column %s", c.Name)
		}
	}
	for _, group := range f.Metadata().RowGroups {
		for _, col := range group.Columns {
			if col.MetaData.Codec != format.Zstd {
				t.Fatal("expected ZSTD")
			}
		}
	}
	rows, err := parquet.Read[v1.CleanPosition](bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if time.UnixMilli(r.MeasuredMS).UTC().Format(time.DateOnly) != p.EventDate {
			t.Fatal("wrong UTC partition")
		}
	}
	return rows
}

func sorted(rows []v1.CleanPosition) []v1.CleanPosition {
	slices.SortFunc(rows, func(a, b v1.CleanPosition) int {
		return cmp.Or(cmp.Compare(a.PhoneID, b.PhoneID), cmp.Compare(a.MeasuredMS, b.MeasuredMS))
	})
	return rows
}
