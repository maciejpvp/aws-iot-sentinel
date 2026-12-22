package discovery

import (
	"fmt"
	"math/rand/v2"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func TestWeeklyDiscovery(t *testing.T) {
	zone, _ := time.LoadLocation("America/New_York")
	start := time.Date(2026, 3, 2, 0, 0, 0, 0, zone)
	end := start.AddDate(0, 0, 20)
	d := v1.Discovery{Rules: configs.Discovery(), Cutoff: end.UnixMilli(), Release: "test"}
	dev := map[string]v1.Device{}
	var rows []Coverage
	for _, phone := range []string{"a", "a2", "b", "c", "d", "e", "f", "g"} {
		dev[phone] = v1.Device{ID: phone, Owner: v1.Person{ID: phone[:1]}}
		for day := 0; day < 14; day++ {
			if day >= 7 && phone == "c" {
				continue
			}
			for h := 0; h < 4; h++ {
				rows = append(rows, Coverage{phone, start.AddDate(0, 0, day).Add(time.Duration(h) * time.Hour).UnixMilli(), 1<<60 - 1})
			}
		}
	}
	var episodes []v1.Encounter
	for _, ab := range [][2]string{{"a", "b"}, {"a2", "b"}, {"a", "a2"}, {"a", "c"}, {"b", "c"}, {"c", "d"}, {"c", "e"}, {"d", "e"}, {"e", "f"}, {"a", "g"}, {"g", "b"}} {
		for _, day := range []int{0, 1, 2, 7, 8, 9} {
			ms := start.AddDate(0, 0, day).UnixMilli()
			e := v1.Encounter{PhoneA: ab[0], PhoneB: ab[1], Kind: "moving", StartMS: ms, EndMS: ms + 600000, EncounterID: fmt.Sprint(ab, day)}
			if ab[0] == "g" {
				e.CrowdP50 = 5
			}
			episodes = append(episodes, e)
		}
	}
	run := func() *v1.Discovery {
		got, err := Build(t.Context(), d, start, end, dev, rows, episodes)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	result := run()
	w := result.Weeks[0]
	if len(result.Weeks) != 2 || w.Until-w.From != 167*hour || len(w.Groups) != 2 || len(w.Edges) != 8 || w.Edges[0].Minutes != 30 || w.Edges[0].Observed != 1680 || w.Rejected["crowd"] != 1 || !slices.Equal(w.Groups[0].Members, []string{"a", "b", "c"}) || !slices.Equal(w.Groups[1].Members, []string{"c", "d", "e"}) {
		t.Fatal(w)
	}
	if len(result.Weeks[1].Uncertain) != 2 || len(result.Weeks[1].Groups) != 0 {
		t.Fatal("missing GPS treated as departure")
	}
	slices.Reverse(episodes)
	if !reflect.DeepEqual(run(), result) {
		t.Fatal("order dependent")
	}
	d.Rules.Crowd++
	if len(run().Weeks[0].Groups[0].Members) != 4 {
		t.Fatal("shared edge must merge triangles")
	}
	d.Rules.Minutes++
	if len(run().Weeks[0].Groups) != 0 {
		t.Fatal("minutes threshold")
	}
	delete(dev, "b")
	if _, err := Build(t.Context(), d, start, end, dev, rows, episodes); err == nil {
		t.Fatal("unknown device")
	}
}

func TestLineage(t *testing.T) {
	r := configs.Discovery()
	week := func(names ...string) v1.DiscoveryWeek {
		w := v1.DiscoveryWeek{}
		for _, s := range names {
			g := v1.Community{}
			for _, ch := range s {
				g.Members = append(g.Members, string(ch))
			}
			w.Groups = append(w.Groups, g)
		}
		return w
	}
	a := week("abcdef")
	match(&a, v1.DiscoveryWeek{}, r, nil)
	b := week("abc", "def")
	match(&b, a, r, nil)
	for _, g := range b.Groups {
		if g.ID == a.Groups[0].ID || !slices.Equal(g.Previous, []string{a.Groups[0].ID}) {
			t.Fatal("split", g)
		}
	}
	c := week("abcdef")
	c.Start = "2026-03-16"
	match(&c, b, r, nil)
	if len(c.Groups[0].Previous) != 2 {
		t.Fatal("merge")
	}
	d := week("abcdeg")
	match(&d, c, r, nil)
	if d.Groups[0].ID != c.Groups[0].ID {
		t.Fatal("continuity")
	}
}

// Labels stay in the test. The detector sees only synthetic coverage and episodes.
func TestLabeledGroups(t *testing.T) {
	start := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 0, 7)
	for _, seed := range []uint64{17, 83} {
		rng := rand.New(rand.NewPCG(seed, 1))
		devices := map[string]v1.Device{}
		var rows []Coverage
		var episodes []v1.Encounter
		expected := map[pair]bool{}
		ids := rng.Perm(36)
		for i, n := range ids {
			a := fmt.Sprintf("p%02d", n)
			devices[a] = v1.Device{ID: a, Owner: v1.Person{ID: a}}
			for h := 0; h < 168; h++ {
				rows = append(rows, Coverage{Phone: a, Hour: start.UnixMilli() + int64(h)*hour, Mask: 1<<60 - 1})
			}
			for j, m := range ids[:i] {
				b := fmt.Sprintf("p%02d", m)
				// Disjoint sets of six with random one-off contacts and a crowded commute.
				related := i/6 == j/6
				if related {
					expected[pair{min(a, b), max(a, b)}] = true
				}
				days, crowd := 1, 0.
				if related {
					days = 4 + rng.IntN(3)
				} else if i%6 == j%6 {
					days, crowd = 5, 8
				}
				for _, day := range rng.Perm(7)[:days] {
					ms := start.AddDate(0, 0, day).UnixMilli() + int64(rng.IntN(23))*hour
					episodes = append(episodes, v1.Encounter{EncounterID: fmt.Sprint(a, b, day), PhoneA: a, PhoneB: b, StartMS: ms, EndMS: ms + int64(10+rng.IntN(10))*60000, Kind: "moving", CrowdP50: crowd})
				}
			}
		}
		d, err := Build(t.Context(), v1.Discovery{Rules: configs.Discovery(), Cutoff: end.UnixMilli()}, start, end, devices, rows, episodes)
		if err != nil {
			t.Fatal(err)
		}
		found := map[pair]bool{}
		for _, g := range d.Weeks[0].Groups {
			for i, a := range g.Members {
				for _, b := range g.Members[i+1:] {
					found[pair{a, b}] = true
				}
			}
		}
		tp := 0
		for p := range found {
			if expected[p] {
				tp++
			}
		}
		t.Logf("seed=%d true positive=%d false positive=%d false negative=%d", seed, tp, len(found)-tp, len(expected)-tp)
		if tp != len(expected) || tp != len(found) {
			t.Fatal("incorrect synthetic communities")
		}
	}
}
