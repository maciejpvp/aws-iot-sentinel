package discovery

import (
	"encoding/json"
	"io"
	"os"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/parquet-go/parquet-go"
)

// Opt-in cross-check against the shared SQL on the default synthetic replay.
func TestCoverageHistory(t *testing.T) {
	path := os.Getenv("SENTINEL_DISCOVERY_LAKE")
	if path == "" {
		t.Skip("requires default 90-day synthetic lake")
	}
	t.Chdir("../..")
	root, err := os.OpenRoot(path)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	data, err := root.ReadFile(v1.EntityKey)
	if err != nil {
		t.Fatal(err)
	}
	devices, err := v1.DecodeDevices(data)
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, d := range devices {
		counts[d.Owner.ID]++
	}
	if len(counts) != 100 {
		t.Fatal("expected reference simulation")
	}
	file, err := root.Open("features/encounters/part.parquet")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		t.Fatal(err)
	}
	episodes, err := parquet.Read[v1.Encounter](file, info.Size())
	if err != nil {
		t.Fatal(err)
	}
	decode := func(name string) *json.Decoder {
		f, err := root.Open("sql/" + name + ".jsonl")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { f.Close() })
		return json.NewDecoder(f)
	}
	var rows []Coverage
	input := decode("coverage")
	for {
		var row Coverage
		err := input.Decode(&row)
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		rows = append(rows, row)
	}
	zone, _ := time.LoadLocation("America/New_York")
	start := time.Date(2026, 1, 5, 0, 0, 0, 0, zone)
	end := start.AddDate(0, 0, 90)
	type key struct {
		week int
		pair pair
	}
	expected := map[key]int{}
	pairs := decode("pair_day")
	for {
		var row struct {
			A    string `json:"phone_a"`
			B    string `json:"phone_b"`
			Day  string `json:"local_date"`
			Both int    `json:"both_observed_s"`
		}
		err := pairs.Decode(&row)
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		a, b := devices[row.A].Owner.ID, devices[row.B].Owner.ID
		if counts[a] != 1 || counts[b] != 1 {
			continue
		}
		day, err := time.Parse(time.DateOnly, row.Day)
		if err != nil {
			t.Fatal(err)
		}
		expected[key{(day.YearDay() - start.YearDay()) / 7, pair{min(a, b), max(a, b)}}] += row.Both / 60
	}
	for _, crowd := range []int{configs.Discovery().Crowd, len(devices) + 1} {
		rules := configs.Discovery()
		rules.Crowd = crowd
		before := time.Now()
		result, err := Build(t.Context(), v1.Discovery{Rules: rules, Release: "test", Cutoff: end.UnixMilli()}, start, end, devices, rows, episodes)
		if err != nil {
			t.Fatal(err)
		}
		var checked, groups, maxSize, edges, unassigned, continuing int
		for i, w := range result.Weeks {
			seen := map[string]bool{}
			edges += len(w.Edges)
			for _, e := range w.Edges {
				if counts[e.A] == 1 && counts[e.B] == 1 {
					if expected[key{i, pair{e.A, e.B}}] != e.Observed {
						t.Fatal("coverage mismatch")
					}
					checked++
				}
			}
			for _, g := range w.Groups {
				groups++
				maxSize = max(maxSize, len(g.Members))
				if len(g.Previous) == 1 && g.ID == g.Previous[0] {
					continuing++
				}
				for _, id := range g.Members {
					seen[id] = true
				}
			}
			unassigned += len(counts) - len(seen)
		}
		if checked == 0 {
			t.Fatal("no comparable pair")
		}
		t.Logf("crowd=%d edges=%d checked=%d groups=%d largest=%d continuing=%d unassigned=%d/%d time=%s", crowd, edges, checked, groups, maxSize, continuing, unassigned, len(counts)*len(result.Weeks), time.Since(before))
	}
}
