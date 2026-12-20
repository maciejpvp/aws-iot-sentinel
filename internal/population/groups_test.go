package population

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestGroupSQLAndSharedWindow(t *testing.T) {
	var queries []Condition
	if err := json.Unmarshal([]byte(`[
 {"op":"AND","children":[{"field":"iso_day","op":"<=","value":7},{"field":"local_hour","op":"=","value":1}]},
 {"op":"AND","children":[{"field":"region","op":"=","value":"Chelsea"},
 {"op":"OR","children":[{"field":"movement","op":"=","value":"long"},{"field":"movement","op":"<>","value":"stationary"}]}]}
 ]`), &queries); err != nil {
		t.Fatal(err)
	}
	rows := []GroupRow{
		{Hour, "Chelsea", "long", 1, 7, 10},
		{Hour, "Chelsea", "stationary", 1, 7, 20},
		{Hour, "Chelsea", "partial", 1, 7, 12},
		{Hour, "Chelsea", "local", 1, 7, 9},
		{2 * Hour, "Chelsea", "stationary", 1, 7, 15},
		{2 * Hour, "Chelsea", "partial", 1, 7, 10},
		{3 * Hour, "Chelsea", "long", 1, 7, 19},
	}
	results, err := EvaluateGroups(t.Context(), rows, Hour, 3*Hour, queries)
	if err != nil {
		t.Fatal(err)
	}
	a, b := results[0], results[1]
	if a.Regions["Chelsea"] != 67 || b.Regions["Chelsea"] != 32 {
		t.Fatal("map must count only matching visible observations in range")
	}
	if !strings.Contains(b.SQL, "FROM population_groups_v1\nWHERE hour_ms >= 3600000 AND hour_ms < 10800000\n  AND devices >= 10\n  AND (region = 'Chelsea' AND (movement = 'long' OR movement <> 'stationary'))") {
		t.Fatal(b.SQL)
	}
	if len(a.Series) != 2 || a.Series[0] != (Sample{HourMS: Hour, Total: 42, Classified: 30, Moving: 10}) || b.Series[0] != (Sample{HourMS: Hour, Total: 22, Classified: 10, Moving: 10}) {
		t.Fatal(results)
	}
	for _, r := range results {
		if r.Series[1] != (Sample{HourMS: 2 * Hour, Total: -1}) {
			t.Fatal("unpaired hour", r)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := EvaluateGroups(ctx, rows, Hour, 3*Hour, queries); err != context.Canceled {
		t.Fatal(err)
	}
}
func TestGroupRowsPrivacyAndFold(t *testing.T) {
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 11, 1, 5, 0, 0, 0, time.UTC).UnixMilli()
	v := View{Start: start, End: start + 2*Hour}
	for h := start; h < v.End; h += Hour {
		for i, n := range []int{7, 6, 9} {
			v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: h, Location: Location{X: i * 50}, Movement: []string{"long", "long", "local"}[i]}, Count: n})
		}
	}
	if len(v.GroupRows(zone, false)) != 0 {
		t.Fatal("combined suppressed cells")
	}
	rows := v.GroupRows(zone, true)
	if len(rows) != 2 || rows[0].HourMS == rows[1].HourMS {
		t.Fatal(rows)
	}
	for _, r := range rows {
		if r.Region != "Pozostałe rejony" || r.Movement != "long" || r.Devices != 13 || r.LocalHour != 1 || r.Weekday != 7 {
			t.Fatal(r)
		}
	}
}
