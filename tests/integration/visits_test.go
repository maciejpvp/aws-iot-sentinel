package integration_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json/v2"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/parquet-go/parquet-go"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/mobility"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

// V901 spans local midnight. A second phone crosses the UTC partition boundary.
// Generate the synthetic samples in memory instead of committing a long trace.
func TestVisitReplay(t *testing.T) {
	ctx := t.Context()
	const start int64 = 1772416800000
	const end int64 = 1772452800000
	in := fixture(t)
	rules := configs.BaselineMobility()
	m := v1.InputManifest{SchemaVersion: 1, RunID: "r01", Source: "fixture", Timezone: rules.Timezone}
	object := func(name string, available int64, rows []v1.Position) {
		t.Helper()
		var b bytes.Buffer
		for _, row := range rows {
			data, err := json.Marshal(row)
			if err != nil {
				t.Fatal(err)
			}
			b.Write(data)
			b.WriteByte('\n')
		}
		key := "raw/positions/v1/ingest_date=" + time.UnixMilli(available).UTC().Format(time.DateOnly) + "/" + name + ".ndjson"
		sum := fmt.Sprintf("%x", sha256.Sum256(b.Bytes()))
		if err := in.Create(ctx, key, bytes.NewReader(b.Bytes())); err != nil {
			t.Fatal(err)
		}
		m.Objects = append(m.Objects, v1.RawObject{Key: key, AvailableMS: available, SHA256: sum})
	}
	position := func(id string, ms int64, offset float64) v1.Position {
		return v1.Position{PhoneID: id, MeasuredMS: ms, LatDeg: rules.OriginLat + offset, LonDeg: rules.OriginLon, AccuracyM: 10}
	}
	var early, late []v1.Position
	for ms := start; ms < end; ms += 60_000 {
		if ms < start+10_800_000 {
			early = append(early, position("p017", ms, 0))
		} else {
			late = append(late, position("p017", ms, 0))
		}
	}
	for ms := end; ms <= end+300_000; ms += 60_000 {
		late = append(late, position("p017", ms, 0.001))
	}
	for ms := start - 7_500_000; ms <= start-6_900_000; ms += 60_000 {
		early = append(early, position("p042", ms, 0))
	}
	early = append(early, position("p042", start-6_660_000, 0.001))
	object("before", start+10_800_000, early)
	object("after", end+300_000, late)
	object("delayed", end+86_400_000, []v1.Position{position("p017", start+90_000, 0.01)})
	req := v1.CleanRequest{SchemaVersion: 1, RunID: "r01", ReleaseID: "visits", AttemptID: "a01", RulesVersion: rules.Version,
		InputManifest: "control/r01/visits.json", FromLocalDate: "2026-03-01", UntilLocalDate: "2026-03-03"}
	const jobKey = "control/r01/visits-job.json"
	replaceJSON(t, in, jobKey, req)
	var previous mobility.Snapshot
	for _, shards := range []int{1, 8} {
		out := files(t, t.TempDir())
		replaceJSON(t, in, req.InputManifest, m)
		clean := jobs.CleanJob{Input: in, Output: out, Shards: shards, Rules: rules.CleanRules}
		report, err := clean.Run(ctx, jobKey)
		if err != nil || len(report.Partitions) != 2 {
			t.Fatalf("expected two UTC partitions: %v", err)
		}
		pub := release.Publisher{Source: out, Store: out, Rules: rules}
		key, err := pub.Run(ctx, report.ManifestKey(), "2026-03-02", []byte(`{"type":"FeatureCollection","features":[]}`))
		if err != nil {
			t.Fatal(err)
		}
		root, err := out.Root.OpenRoot("published/r01/visits")
		if err != nil {
			t.Fatal(err)
		}
		docs, err := release.Load(ctx, adapters.Files{Root: root})
		root.Close()
		if err != nil || len(docs) != 3 || key != "published/r01/visits/manifest.json" || len(docs["population/hourly.json"]) == 0 || bytes.Contains(docs["population/hourly.json"], []byte("p017")) {
			t.Fatalf("aggregate publication: %v", err)
		}
		visits := jobs.VisitJob{Input: out, Rules: rules}
		first, err := visits.Run(ctx, report.ManifestKey(), "2026-03-01")
		if err != nil || len(first.Visits) != 2 || !first.Visits[0].IsOpen || first.Visits[0].EndMS != nil || first.Visits[1].PhoneID != "p042" ||
			len(first.Exits) != 1 || !first.Exits[0].Gap {
			t.Fatalf("wrong first snapshot: %v", err)
		}
		got, err := visits.Run(ctx, report.ManifestKey(), "2026-03-02")
		if err != nil || len(got.Visits) != 3 || len(got.Places) != 2 || len(got.Exits) != 2 {
			t.Fatalf("wrong second snapshot: %v", err)
		}
		v := got.Visits[0]
		if v.VisitID != first.Visits[0].VisitID || v.StartMS != start || v.EndMS == nil || *v.EndMS != end || got.Exits[0].ConfirmedMS == nil || *got.Exits[0].ConfirmedMS != end+300_000 ||
			v.Coverage != 1 || got.Places[0].VisitDays != 2 || got.Places[0].DwellS != 36000 ||
			got.Visits[2].StartMS != start-7_500_000 || got.Visits[2].EndMS == nil || *got.Visits[2].EndMS != start-6_900_000 {
			t.Fatal("split visit, incorrect coverage or unconfirmed departure")
		}
		if shards == 1 {
			previous = got
			roundTrip(t, got.Visits)
			roundTrip(t, got.Places)
		} else if !reflect.DeepEqual(got, previous) {
			t.Fatal("object order or shards changed visits")
		}
		slices.Reverse(m.Objects)
		if err := out.Root.WriteFile(report.Partitions[0].Key, []byte("corrupt"), 0600); err != nil {
			t.Fatal(err)
		}
		if partial, err := visits.Run(ctx, report.ManifestKey(), "2026-03-02"); !errors.Is(err, jobs.ErrInvalid) || len(partial.Visits) > 0 {
			t.Fatal("accepted corrupt Clean input")
		}
	}
}

func roundTrip[T any](t *testing.T, rows []T) {
	t.Helper()
	var b bytes.Buffer
	if err := parquet.Write(&b, rows); err != nil {
		t.Fatal(err)
	}
	got, err := parquet.Read[T](bytes.NewReader(b.Bytes()), int64(b.Len()))
	if err != nil || !reflect.DeepEqual(got, rows) {
		t.Fatalf("Parquet round trip: %v", err)
	}
}
