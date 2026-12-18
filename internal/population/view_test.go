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
