package population

import (
	"fmt"
	"testing"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func TestDisjointGroups(t *testing.T) {
	const h = 1000 * Hour
	for _, synthetic := range []bool{false, true} {
		b := Builder{Synthetic: synthetic, View: View{Start: h, End: h + Hour}}
		for i := 0; i < Minimum+1; i++ {
			x := -1.
			if i == Minimum {
				x = 10
			}
			for _, p := range []struct {
				at, available int64
				x             float64
			}{
				{h + Hour/2, h + Hour, x}, {h, h + 1, x - 100}, {h + Hour - 1, h + Hour + 1, 5000}, {h + 1, h + 2, x + 10},
			} {
				b.Observe(v1.CleanPosition{PhoneID: fmt.Sprint(i), MeasuredMS: p.at, AvailableMS: p.available, XM: p.x})
			}
		}
		v := b.Finish()
		g := v.Groups[0]
		if g.Count != Minimum || g.Movement != "local" || g.X != -1 {
			t.Fatal(g)
		}
		a := v.Analyze(Filter{}, time.UTC)
		c := a.Distribution[0].Clusters[0]
		if synthetic {
			if len(v.Groups) != 2 || len(c.Cells) != 2 || c.Total != Minimum+1 || len(c.Members) != c.Total || c.Density != 88 || c.DX != 100 {
				t.Fatal(c)
			}
			filtered := v.Analyze(Filter{Cells: []Location{{0, 0}}}, time.UTC)
			if filtered.Series[0].Total != 1 || filtered.Distribution[0].Clusters[0].Density != 16 {
				t.Fatal(filtered)
			}
		} else if len(v.Groups) != 1 || c.Members != nil || c.DX != 0 || c.Total != Minimum {
			t.Fatal("suppression failed")
		}
	}
}

func TestForecastChronology(t *testing.T) {
	const h = 1000 * Hour
	v := View{Start: h, End: h + 4*Hour}
	for d := 0; d <= 28; d++ {
		for i := 1; i <= 3; i++ {
			n := i
			if d == 0 {
				n += 2
			}
			v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: h + int64(i-1-d*24)*Hour, Movement: "long"}, Count: n})
		}
	}
	a := v.Analyze(Filter{}, time.UTC)
	s := a.Series[0]
	if s.N != 28 || *s.Forecast != 1 || *s.Low != 1 || *s.High != 1 || *s.P != 1./29 || *a.MAE != 2 || *a.Correlation != 1 || a.Cases != 3 || a.Series[3].Total != -1 {
		t.Fatal(a)
	}
	if sub := v.Analyze(Filter{From: h + Hour, Until: h + 2*Hour}, time.UTC); sub.Cases != 1 || *sub.MAE != 2 || sub.Correlation != nil {
		t.Fatal("interval ignored")
	}
	v.Groups[0].Count = 100
	if *v.Analyze(Filter{}, time.UTC).Series[0].Forecast != 1 {
		t.Fatal("target leakage")
	}
	if v.Analyze(Filter{Movement: "local"}, time.UTC).Correlation != nil {
		t.Fatal("constant sequence")
	}
}

func TestCohortAndProximity(t *testing.T) {
	const h = 1000 * Hour
	v := View{Start: h, End: h + Hour, Tracks: map[int64]Tracks{h: {}}, Index: ContextIndex{}}
	f := Filter{Cohort: Cohorts["young"], Ages: map[string]int{}}
	g := PopulationGroup{Key: Key{HourMS: h, Movement: "stationary"}}
	for i := 0; i <= Minimum; i++ {
		id := fmt.Sprint(i)
		g.Members = append(g.Members, id)
		g.Count++
		f.Ages[id] = 35
		for ms := h; ms <= h+300000; ms += 30000 {
			v.Tracks[h][id] = append(v.Tracks[h][id], TrackPoint{ms, 0, 0})
		}
	}
	v.Groups = []PopulationGroup{g}
	f.Ages["0"] = 17
	v.Tracks[h]["0"] = []TrackPoint{{h, 0, 0}, {h + 300000, 0, 0}}
	v.Enrich([]POI{{ID: "park", Lon: -73.99, Lat: 40.75}})
	a := v.Analyze(f, time.UTC)
	if a.Series[0].Total != Minimum || a.Related["middle"] != Minimum || len(a.Visits) != 0 || len(a.Distribution[0].Cells) > 0 {
		t.Fatal(a)
	}
	if a.Regions[g.Location.Region()] != Minimum {
		t.Fatal("missing regional aggregate at the privacy threshold")
	}
	f.Owners = map[string]string{"1": "one", "2": "one"}
	if small := v.Analyze(f, time.UTC); small.Series[0].Total != -1 || len(small.Related) != 0 {
		t.Fatal("two devices counted as two people")
	}
	f.Owners = nil
	f.Ages["1"] = 45
	if small := v.Analyze(f, time.UTC); small.Series[0].Total != -1 || len(small.Regions) != 0 {
		t.Fatal("small cohort disclosed")
	}
	b := v.Analyze(Filter{Place: "park"}, time.UTC)
	if b.Visits["park"] != Minimum || b.Series[0].Total != Minimum {
		t.Fatal("gap counted as dwell")
	}
}

func BenchmarkAnalyzeWeek(b *testing.B) {
	const start = 10000 * Hour
	v := View{Start: start, End: start + 35*24*Hour, Index: ContextIndex{}}
	for h := start; h < v.End; h += Hour {
		v.Index[h] = map[string]Context{}
		for i := 0; i < 100; i++ {
			id := fmt.Sprint(i)
			v.Index[h][id] = Context{Origin: "Chelsea"}
			v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: h, Location: Location{i % 10, i / 10}, Movement: "local"}, Count: 1, Members: []string{id}})
		}
	}
	f := Filter{From: v.End - 7*24*Hour, Until: v.End}
	b.ReportAllocs()
	for b.Loop() {
		if a := v.Analyze(f, time.UTC); a.Hours != 16800 || a.Cases != 168 {
			b.Fatal("wrong weekly totals")
		}
	}
}

func TestEndpointDisplacementAndCoverage(t *testing.T) {
	const h = 1000 * Hour
	b := Builder{Synthetic: true, View: View{Start: h, End: h + 2*Hour, Index: ContextIndex{}}}
	for _, row := range []struct {
		id string
		ms int64
		x  float64
	}{
		{"loop", 0, 0}, {"loop", Hour / 4, 2000}, {"loop", Hour / 2, 0},
		{"short", 0, 0}, {"short", Hour/2 - 1, 2000},
		{"a", 0, -100}, {"a", Hour / 2, 0}, {"b", 0, -200}, {"b", Hour / 2, 0},
		{"other", Hour, 0}, {"other", Hour + Hour/2, 1000},
	} {
		b.Observe(v1.CleanPosition{PhoneID: row.id, MeasuredMS: h + row.ms, AvailableMS: h + row.ms, XM: row.x})
	}
	v := b.Finish()
	v.Enrich(nil)
	a := v.Analyze(Filter{}, time.UTC)
	s := a.Series[0]
	if s.Total != 4 || s.Classified != 3 || s.Moving != 2 || a.Distribution[0].Counts["stationary"] != 1 || a.Distribution[1].Counts["long"] != 1 {
		t.Fatal(a)
	}
	one := v.Analyze(Filter{Device: "a"}, time.UTC)
	if one.Distribution[0].Clusters[0].DX != 100 || one.Series[1].Total != -1 || one.Hours != 1 {
		t.Fatal(one)
	}
	if v.Analyze(Filter{}, time.UTC).Series[0] != s {
		t.Fatal("filter mutated shared state")
	}
}

func TestOwnerOrderAndSuppression(t *testing.T) {
	const h = 1000 * Hour
	v := View{Start: h, End: h + Hour, Index: ContextIndex{h: {}}}
	f := Filter{Cohort: Cohorts["young"], Ages: map[string]int{}, Owners: map[string]string{}}
	for i, kind := range []string{"stationary", "local"} {
		g := PopulationGroup{Key: Key{HourMS: h, Movement: kind, Location: Location{X: i * 10}}, Count: Minimum}
		for j := range Minimum {
			id := fmt.Sprint(i, "-", j)
			g.Members = append(g.Members, id)
			f.Ages[id] = 36
			f.Owners[id] = fmt.Sprint(j)
		}
		v.Groups = append(v.Groups, g)
	}
	for range 2 {
		s := v.Analyze(f, time.UTC).Series[0]
		if s.Total != Minimum || s.Moving != Minimum || s.Classified != Minimum {
			t.Fatal(s)
		}
		v.Groups[0], v.Groups[1] = v.Groups[1], v.Groups[0]
	}
	f.Ages["extra"] = 32
	v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: h, Movement: "partial"}, Count: 1, Members: []string{"extra"}})
	if a := v.Analyze(f, time.UTC); a.Series[0].Total != -1 || a.Hours != 0 || a.Cases != 0 {
		t.Fatal("small residual category visible")
	}
}

func TestNearestRankAndMissingHistory(t *testing.T) {
	const h = 1000 * Hour
	v := View{Start: h, End: h + Hour}
	for d := 0; d <= 11; d++ {
		kind := "local"
		if d == 11 {
			kind = "partial"
		}
		v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: h - int64(d)*24*Hour, Movement: kind}, Count: max(1, d)})
	}
	a := v.Analyze(Filter{}, time.UTC)
	s := a.Series[0]
	if s.N != 10 || *s.Low != 1 || *s.High != 9 || *s.Forecast != 5.5 || *a.MAE != 4.5 || *s.P != 1 {
		t.Fatal(a)
	}
	v.Groups[0].Movement = "partial"
	if a := v.Analyze(Filter{}, time.UTC); a.Cases != 0 || a.MAE != nil || a.Series[0].P != nil {
		t.Fatal("partial hour scored")
	}
}

func TestLocalHourAcrossClockChanges(t *testing.T) {
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		target, prior string
		match         bool
	}{
		{"2026-03-09T02:00:00-04:00", "2026-03-08T01:00:00-05:00", false},
		{"2026-11-01T01:00:00-05:00", "2026-10-31T01:00:00-04:00", false},
		{"2026-11-01T01:00:00-04:00", "2026-10-31T01:00:00-04:00", true},
		{"2026-11-02T01:00:00-05:00", "2026-11-01T01:00:00-05:00", true},
	} {
		h, _ := time.Parse(time.RFC3339, tc.target)
		p, _ := time.Parse(time.RFC3339, tc.prior)
		v := View{Start: h.UnixMilli(), End: h.UnixMilli() + Hour}
		for _, ts := range []time.Time{h, p} {
			v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: ts.UnixMilli(), Movement: "long"}, Count: 10})
		}
		if s := v.Analyze(Filter{}, zone).Series[0]; (s.PreviousMoving != nil) != tc.match {
			t.Fatal(tc, s)
		}
	}
}

func FuzzDistributionConservesCounts(f *testing.F) {
	f.Add([]byte{0, 0, 1, 1, 255, 255, 0, 0})
	f.Add([]byte{128, 127, 5, 6})
	f.Fuzz(func(t *testing.T, data []byte) {
		v := View{Start: Hour, End: 2 * Hour}
		for i := 1; i < len(data) && i < 256; i += 2 {
			cell := Location{int(int8(data[i-1])), int(int8(data[i]))}
			v.Groups = append(v.Groups, PopulationGroup{Key: Key{HourMS: Hour, Location: cell, Movement: "local"}, Count: 1})
		}
		a := v.Analyze(Filter{}, time.UTC)
		d := a.Distribution[0]
		for _, clusters := range [][]Cluster{d.Cells, d.Clusters} {
			total := 0
			for _, c := range clusters {
				total += c.Total
				if c.Density != float64(c.Total)*16/float64(len(c.Cells)) {
					t.Fatal("incorrect occupied area")
				}
			}
			if total != len(v.Groups) || total != a.Hours || total != a.Series[0].Classified || total != d.Counts["local"] {
				t.Fatal("lost or duplicated observations")
			}
		}
	})
}
