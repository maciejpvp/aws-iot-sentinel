package integration_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

func fixture(t *testing.T) adapters.Files {
	t.Helper()
	dir := t.TempDir()
	if err := os.CopyFS(dir, os.DirFS("../../testdata")); err != nil {
		t.Fatal(err)
	}
	return files(t, dir)
}

func replaceJSON(t *testing.T, in adapters.Files, key string, v any) {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	if err := in.Root.WriteFile(key, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestOrderAndShards(t *testing.T) {
	ctx := t.Context()
	for _, name := range []string{"boundaries", "duplicate"} {
		t.Run(name, func(t *testing.T) {
			in := fixture(t)
			run := func(shards int) []v1.CleanPosition {
				out := files(t, t.TempDir())
				job := jobs.CleanJob{Input: in, Output: out, Shards: shards, Rules: configs.Baseline()}
				m, err := job.Run(ctx, "control/r01/"+name+"-job.json")
				if err != nil {
					t.Fatal(err)
				}
				if name == "boundaries" && (len(m.Partitions) != 2 || m.Partitions[0].EventDate != "2026-03-07" ||
					m.Partitions[0].Rows != 1 || m.Partitions[1].Rows != 5 || m.LowAccuracy != 1) {
					t.Fatal("incorrect UTC partitions or quality count")
				}
				var rows []v1.CleanPosition
				for _, p := range m.Partitions {
					rows = append(rows, readPart(t, ctx, out, p)...)
				}
				return sorted(rows)
			}
			first := run(1)
			key := "control/r01/" + name + ".json"
			input, err := v1.DecodeManifest(read(t, ctx, in, key))
			if err != nil {
				t.Fatal(err)
			}
			slices.Reverse(input.Objects)
			replaceJSON(t, in, key, input)
			if !reflect.DeepEqual(first, run(7)) {
				t.Fatal("output depends on manifest order or shard count")
			}
			if name == "boundaries" {
				for i, want := range []float64{-1, 15, 25185, 15, -1, 300} {
					gap := first[i].GapS
					if want < 0 && gap != nil || want >= 0 && (gap == nil || *gap != want) {
						t.Fatalf("incorrect gap at row %d", i)
					}
				}
				if first[0].QualityFlag != "OK" || first[1].QualityFlag != "LOW_ACCURACY" || first[0].AvailableMS <= first[1].AvailableMS {
					t.Fatal("late arrival or accuracy threshold lost")
				}
				loc, err := time.LoadLocation("America/New_York")
				if err != nil {
					t.Fatal(err)
				}
				if time.UnixMilli(first[2].MeasuredMS).In(loc).Hour() != 1 || time.UnixMilli(first[3].MeasuredMS).In(loc).Hour() != 3 {
					t.Fatal("fixture no longer crosses the DST transition")
				}
			}
		})
	}
}

func TestBadInput(t *testing.T) {
	ctx := t.Context()
	for _, tc := range []struct {
		name   string
		change func(*v1.InputManifest)
		want   error
	}{
		{"checksum", func(m *v1.InputManifest) { m.Objects[1].SHA256 = strings.Repeat("0", 64) }, jobs.ErrInvalid},
		{"measurement after delivery", func(m *v1.InputManifest) { m.Objects[0].AvailableMS = 1772452769999 }, jobs.ErrInvalid},
		{"wrong run", func(m *v1.InputManifest) { m.RunID = "r02" }, jobs.ErrInvalid},
		{"wrong zone", func(m *v1.InputManifest) { m.Timezone = "UTC" }, jobs.ErrInvalid},
		{"missing records", func(m *v1.InputManifest) { m.Expected[0].UniquePositions++ }, jobs.ErrIncomplete},
		{"unexpected records", func(m *v1.InputManifest) { m.Expected[0].UniquePositions-- }, jobs.ErrIncomplete},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in, out := fixture(t), files(t, t.TempDir())
			key := "control/r01/duplicate.json"
			m, err := v1.DecodeManifest(read(t, ctx, in, key))
			if err != nil {
				t.Fatal(err)
			}
			tc.change(&m)
			replaceJSON(t, in, key, m)
			j := jobs.CleanJob{Input: in, Output: out, Rules: configs.Baseline(), Shards: 2}
			result, err := j.Run(ctx, duplicateJob)
			if !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			if _, err := out.Root.Stat(result.ManifestKey()); !errors.Is(err, fs.ErrNotExist) {
				t.Fatal("published bad input")
			}
		})
	}
}

type failCommit struct{ adapters.Files }

func (f failCommit) Create(ctx context.Context, key string, body io.ReadSeeker) error {
	if strings.HasSuffix(key, "/clean.json") {
		return io.ErrShortWrite
	}
	return f.Files.Create(ctx, key, body)
}

func TestRetry(t *testing.T) {
	ctx := t.Context()
	in, out := fixture(t), files(t, t.TempDir())
	job := jobs.CleanJob{Input: in, Output: failCommit{out}, Rules: configs.Baseline(), Shards: 1}
	first, err := job.Run(ctx, duplicateJob)
	if !errors.Is(err, io.ErrShortWrite) || len(first.Partitions) != 1 {
		t.Fatal("expected failure after writing Parquet")
	}
	if _, err := out.Root.Stat(first.ManifestKey()); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("partial result committed")
	}
	job.Output = out
	req := first.CleanRequest
	req.AttemptID = "a02"
	replaceJSON(t, in, duplicateJob, req)
	retry, err := job.Run(ctx, duplicateJob)
	if err != nil {
		t.Fatal(err)
	}
	if first.Partitions[0].Key == retry.Partitions[0].Key ||
		!reflect.DeepEqual(readPart(t, ctx, out, first.Partitions[0]), readPart(t, ctx, out, retry.Partitions[0])) {
		t.Fatal("retry changed or reused the first attempt")
	}
	saved := read(t, ctx, out, retry.ManifestKey())
	req.AttemptID = "a03"
	replaceJSON(t, in, duplicateJob, req)
	if _, err := job.Run(ctx, duplicateJob); !errors.Is(err, fs.ErrExist) || !bytes.Equal(saved, read(t, ctx, out, retry.ManifestKey())) {
		t.Fatal("late attempt replaced committed result")
	}
}

type cancelOnRead struct {
	jobs.Source
	cancel context.CancelFunc
}

func (s cancelOnRead) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	f, err := s.Source.Open(ctx, key)
	if strings.HasPrefix(key, "raw/") {
		s.cancel()
	}
	return f, err
}

func TestCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	out := files(t, t.TempDir())
	job := jobs.CleanJob{Input: cancelOnRead{files(t, "../../testdata"), cancel}, Output: out, Rules: configs.Baseline(), Shards: 1}
	if _, err := job.Run(ctx, duplicateJob); !errors.Is(err, context.Canceled) {
		t.Fatalf("lost cancellation: %v", err)
	}
	if entries, err := fs.ReadDir(out.Root.FS(), "."); err != nil || len(entries) != 0 {
		t.Fatal("output after cancellation")
	}
}

// March 8 is a 23-hour local day in New York. Deliveries may arrive later.
func TestLocalWindow(t *testing.T) {
	for _, tc := range []struct {
		instant string
		ok      bool
	}{
		{"2026-03-08T04:59:59.999Z", false},
		{"2026-03-08T05:00:00Z", true},
		{"2026-03-09T03:59:59.999Z", true},
		{"2026-03-09T04:00:00Z", false},
	} {
		t.Run(tc.instant, func(t *testing.T) {
			ctx := t.Context()
			in, out := fixture(t), files(t, t.TempDir())
			stamp, err := time.Parse(time.RFC3339, tc.instant)
			if err != nil {
				t.Fatal(err)
			}
			raw := v1.Position{PhoneID: "p017", MeasuredMS: stamp.UnixMilli(), AccuracyM: 10}
			data, err := json.Marshal(raw)
			if err != nil {
				t.Fatal(err)
			}
			data = append(data, '\n')
			key := "raw/positions/v1/ingest_date=2026-03-10/window.ndjson"
			if err := in.Create(ctx, key, bytes.NewReader(data)); err != nil {
				t.Fatal(err)
			}
			obj := v1.RawObject{Key: key, AvailableMS: 1773100800000, SHA256: fmt.Sprintf("%x", sha256.Sum256(data))}
			req, err := v1.DecodeCleanRequest(read(t, ctx, in, duplicateJob))
			if err != nil {
				t.Fatal(err)
			}
			req.FromLocalDate, req.UntilLocalDate = "2026-03-08", "2026-03-09"
			replaceJSON(t, in, duplicateJob, req)
			replaceJSON(t, in, req.InputManifest, v1.InputManifest{
				SchemaVersion: 1, RunID: req.RunID, Source: "mqtt", Timezone: "America/New_York",
				Objects: []v1.RawObject{obj},
			})
			job := jobs.CleanJob{Input: in, Output: out, Shards: 1, Rules: configs.Baseline()}
			result, err := job.Run(ctx, duplicateJob)
			if tc.ok && (err != nil || result.CleanRows != 1) || !tc.ok && !errors.Is(err, jobs.ErrInvalid) {
				t.Fatalf("incorrect local window handling: %v", err)
			}
		})
	}
}

func TestCleanRecoveryRejectsInvalidDigest(t *testing.T) {
	ctx := t.Context()
	in := fixture(t)
	job := jobs.CleanJob{Input: in, Output: in, Rules: configs.Baseline(), Shards: 1}
	m, err := job.Run(ctx, duplicateJob)
	if err != nil {
		t.Fatal(err)
	}
	m.Partitions[0].SHA256 = "bad"
	replaceJSON(t, in, m.ManifestKey(), m)
	if _, err := job.Committed(ctx, duplicateJob); !errors.Is(err, jobs.ErrInvalid) {
		t.Fatal("corrupt retry manifest accepted")
	}
}

type lostCommit struct {
	adapters.Files
	writes   int
	attempts int
}

func (s *lostCommit) Create(ctx context.Context, key string, body io.ReadSeeker) error {
	s.attempts++
	if err := s.Files.Create(ctx, key, body); err != nil {
		return err
	}
	s.writes++
	if strings.HasSuffix(key, "/clean.json") {
		return io.ErrUnexpectedEOF
	}
	return nil
}

func TestResumeClean(t *testing.T) {
	ctx := t.Context()
	in := fixture(t)
	exists := func(_ context.Context, key string) (bool, error) {
		_, err := in.Root.Stat(key)
		if errors.Is(err, fs.ErrNotExist) {
			return false, nil
		}
		return err == nil, err
	}
	job := jobs.CleanJob{Input: in, Output: failCommit{in}, Rules: configs.Baseline(), Shards: 1}
	first, err := job.Resume(ctx, duplicateJob, "first", exists)
	if !errors.Is(err, io.ErrShortWrite) || len(first.Partitions) != 1 {
		t.Fatal("expected interrupted commit", err)
	}
	dst := &lostCommit{Files: in}
	job.Output = dst
	saved, err := job.Resume(ctx, duplicateJob, "second", exists)
	if err != nil || saved.AttemptID != "second" || saved.Partitions[0].Key == first.Partitions[0].Key || dst.attempts != 2 {
		t.Fatal("failed to reconcile lost response", err)
	}
	again, err := job.Resume(ctx, duplicateJob, "third", exists)
	if err != nil || !reflect.DeepEqual(saved, again) || dst.attempts != 2 {
		t.Fatal("replayed committed work", err)
	}
	job.Rules.Version += "-changed"
	if _, err := job.Resume(ctx, duplicateJob, "fourth", exists); !errors.Is(err, jobs.ErrInvalid) {
		t.Fatal("accepted different rules", err)
	}
	job.Rules = configs.Baseline()
	data := read(t, ctx, in, saved.InputManifest)
	if err := in.Root.WriteFile(saved.InputManifest, append(data, ' '), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := job.Resume(ctx, duplicateJob, "fifth", exists); !errors.Is(err, jobs.ErrInvalid) {
		t.Fatal("accepted changed input", err)
	}
	if err := in.Root.WriteFile(saved.InputManifest, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := in.Root.WriteFile(saved.Partitions[0].Key, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := job.Resume(ctx, duplicateJob, "sixth", exists); !errors.Is(err, jobs.ErrInvalid) || dst.attempts != 2 {
		t.Fatal("accepted or overwrote corrupt partition", err)
	}
	if _, err := job.Resume(ctx, "control/r01/conflict-job.json", "conflict", exists); !errors.Is(err, jobs.ErrConflict) || dst.attempts != 3 {
		t.Fatal("expected one quarantine write and no retry", err)
	}
}

func TestDirectCatalogRecovery(t *testing.T) {
	in := fixture(t)
	dst := &lostCommit{Files: in}
	job := jobs.CleanJob{Input: in, Output: dst, Rules: configs.Baseline(), Shards: 1}
	ctx := t.Context()
	m, err := job.RunForCatalog(ctx, duplicateJob)
	if err != nil || m.AttemptID != "a01" || dst.attempts != 2 || dst.writes != 2 {
		t.Fatal("lost response after commit", err)
	}
	saved := read(t, ctx, in, m.ManifestKey())
	again, err := job.RunForCatalog(ctx, duplicateJob)
	if err != nil || !reflect.DeepEqual(m, again) || dst.attempts != 3 || dst.writes != 2 ||
		!bytes.Equal(saved, read(t, ctx, in, m.ManifestKey())) {
		t.Fatal("expected original committed attempt after rejected write", err)
	}
}

func TestQuarantineReplay(t *testing.T) {
	ctx := t.Context()
	store := fixture(t)
	req, err := v1.DecodeCleanRequest(read(t, ctx, store, duplicateJob))
	if err != nil {
		t.Fatal(err)
	}
	input, err := v1.DecodeManifest(read(t, ctx, store, req.InputManifest))
	if err != nil {
		t.Fatal(err)
	}
	original := input.Objects[1]
	data := append([]byte("{}\n"), read(t, ctx, store, original.Key)...)
	input.Objects[1].Key += "-bad"
	input.Objects[1].SHA256 = fmt.Sprintf("%x", sha256.Sum256(data))
	if err := store.Create(ctx, input.Objects[1].Key, bytes.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	req.InputManifest = "control/r01/partial.json"
	req.ReleaseID = "partial"
	replaceJSON(t, store, req.InputManifest, input)
	replaceJSON(t, store, "control/r01/partial-job.json", req)
	job := jobs.CleanJob{Input: store, Output: store, Rules: configs.Baseline(), Shards: 1}
	m, err := job.Run(ctx, "control/r01/partial-job.json")
	if err != nil || m.ValidatePartitions() != nil || m.RawRows != 5 || m.Rejected != 1 || m.Duplicates != 1 || m.CleanRows != 3 {
		t.Fatal("balance", err)
	}
	var report v1.Quarantine
	raw := read(t, ctx, store, "control/r01/partial/a01/validation/1-1/quarantine.json")
	if json.Unmarshal(raw, &report, json.RejectUnknownMembers(true)) != nil || report.Reason != "INVALID_POSITION" || report.InputSHA256 != m.InputSHA256 || !slices.Equal(report.Records, []v1.RecordRef{{Object: 1, Line: 1}}) {
		t.Fatal("invalid rejection")
	}
	input.CorrectionOf = &v1.Correction{Manifest: req.InputManifest, SHA256: m.InputSHA256}
	input.Objects[1] = original
	req.ReleaseID = "corrected"
	req.InputManifest = "control/r01/corrected.json"
	const key = "control/r01/corrected-job.json"
	replaceJSON(t, store, req.InputManifest, input)
	replaceJSON(t, store, key, req)
	exists := func(_ context.Context, key string) (bool, error) {
		_, err := store.Root.Stat(key)
		if errors.Is(err, fs.ErrNotExist) {
			return false, nil
		}
		return err == nil, err
	}
	first, err := job.Resume(ctx, key, "one", exists)
	if err != nil || first.Rejected != 0 || first.CleanRows != 3 || first.Duplicates != 1 || first.InputSHA256 == m.InputSHA256 {
		t.Fatal("correction", err)
	}
	again, err := job.Resume(ctx, key, "two", exists)
	if err != nil || !reflect.DeepEqual(first, again) {
		t.Fatal("replayed correction changed", err)
	}
	input.CorrectionOf.SHA256 = strings.Repeat("0", 64)
	replaceJSON(t, store, req.InputManifest, input)
	if _, err := job.Resume(ctx, key, "three", exists); !errors.Is(err, jobs.ErrInvalid) {
		t.Fatal("accepted false parent", err)
	}
}
