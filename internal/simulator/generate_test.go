package simulator

import (
	"context"
	"encoding/json/v2"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/telemetry"
)

func TestRawReplay(t *testing.T) {
	ctx := t.Context()
	read := func(name string) []byte {
		data, err := os.ReadFile("../../testdata/nyc/" + name)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	geo, poi := read("district.geojson"), read("poi.json")
	zone, err := time.LoadLocation(configs.Baseline().Timezone)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 3, 8, 0, 0, 0, 0, zone)
	cfg := Config{People: 8, Days: 1, Seconds: 120, Seed: 42, Scope: "midtown", Noise: 3, Missing: .01, Duplicate: .1, Delay: .1, Disorder: .5, Jitter: .1, Spread: 1}
	var original v1.InputManifest
	for attempt := range 2 {
		root, err := os.OpenRoot(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		defer root.Close()
		dst := adapters.Files{Root: root}
		m, err := Generate(ctx, dst, cfg, start, geo, poi)
		if err != nil {
			t.Fatal(err)
		}
		if attempt == 1 {
			if !reflect.DeepEqual(original, m) {
				t.Fatal("seed was not deterministic")
			}
			break
		}
		original = m
		entries, err := os.ReadDir(root.Name())
		if err != nil || len(entries) != 1 || entries[0].Name() != "raw" {
			t.Fatal("non-raw output")
		}
		registry, err := jobs.Registry(ctx, dst, m)
		if err != nil || len(registry) < cfg.People {
			t.Fatal("bad registry", err)
		}
		last := map[string]int64{}
		var delayed, unordered bool
		for _, o := range m.Objects {
			f, err := root.Open(o.Key)
			if err != nil {
				t.Fatal(err)
			}
			err = telemetry.ReadRaw(f, func(p v1.Position) error {
				if registry[p.PhoneID].ID == "" || p.MeasuredMS < start.UnixMilli() || p.MeasuredMS >= start.Add(23*time.Hour).UnixMilli() || p.MeasuredMS > o.AvailableMS || p.LatDeg < 40.74 || p.LatDeg > 40.77 {
					t.Fatal("invalid observation")
				}
				if o.AvailableMS-p.MeasuredMS > 3600000 {
					delayed = true
				} else if p.MeasuredMS < last[p.PhoneID] {
					unordered = true
				}
				last[p.PhoneID] = p.MeasuredMS
				return nil
			})
			f.Close()
			if err != nil {
				t.Fatal(err)
			}
		}
		if !delayed || !unordered {
			t.Fatal("missing telemetry imperfections")
		}
		req := v1.CleanRequest{SchemaVersion: 1, RunID: "nyc", ReleaseID: "v01", AttemptID: "a01", RulesVersion: configs.Baseline().Version, InputManifest: "control/nyc/raw.json", FromLocalDate: "2026-03-08", UntilLocalDate: "2026-03-09"}
		if err := root.MkdirAll("control/nyc", 0700); err != nil {
			t.Fatal(err)
		}
		for key, value := range map[string]any{"control/nyc/job.json": req, req.InputManifest: m} {
			b, err := json.Marshal(value)
			if err != nil {
				t.Fatal(err)
			}
			if err = root.WriteFile(key, b, 0600); err != nil {
				t.Fatal(err)
			}
		}
		job := jobs.CleanJob{Input: dst, Output: dst, Rules: configs.Baseline(), Shards: 2}
		result, err := job.Run(ctx, "control/nyc/job.json")
		if err != nil || result.Duplicates == 0 || result.RawRows != result.CleanRows+result.Duplicates || len(result.Partitions) != 2 {
			t.Fatal("clean replay", err)
		}
		if err = root.WriteFile(v1.EntityKey, []byte("[]"), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err = jobs.Registry(ctx, dst, m); err == nil {
			t.Fatal("accepted altered registry")
		}
	}
}
func TestGuard(t *testing.T) {
	cfg := Config{People: 100000, Days: 1, Scope: "manhattan", Seconds: 60}
	if cfg.Validate() == nil {
		t.Fatal("large run without opt-in")
	}
	cfg.Large = true
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Generate(ctx, nil, cfg, time.Time{}, nil, nil); err != context.Canceled {
		t.Fatal(err)
	}
	cfg.Missing = -1
	if cfg.Validate() == nil {
		t.Fatal("negative probability")
	}
}
