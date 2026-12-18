package mobility

import (
	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"testing"
)

func TestTrips(t *testing.T) {
	day := history(t, "2026-03-02").day
	start := day.Start.UnixMilli()
	tracks := Traces{}
	var s Snapshot
	for i := range 5 {
		ms := start + int64(i)*1_200_000
		id := "A"
		if i%2 == 1 {
			id = "B"
		}
		s.Visits = append(s.Visits, v1.Visit{PhoneID: "a", StartMS: ms, EndMS: new(ms + 600_000), PlaceID: &id})
		for j := range 10 {
			if i == 3 && j >= 3 && j < 7 {
				continue
			}
			tracks["a"] = append(tracks["a"], v1.CleanPosition{MeasuredMS: ms + 600_000 + int64(j)*60_000, XM: float64(j) * 80})
		}
	}
	trips, routes := Trips(s, tracks, day, configs.BaselineMobility())
	if len(trips) != 4 || len(routes) != 2 || routes[0].TripCount != 2 || routes[0].DistinctDays != 1 || *trips[0].RouteID != *trips[2].RouteID || trips[3].RouteID != nil || trips[3].Coverage != 0.6 {
		t.Fatalf("bad route classification: %+v", routes)
	}
	if frechet([]point{{}, {x: 1}}, []point{{}, {x: 100}, {x: 1}}) != 99 {
		t.Fatal("ignored detour")
	}
}

func TestEncounterContinuity(t *testing.T) {
	r := configs.BaselineMobility()
	start := history(t, "2026-03-02").day.Start.UnixMilli()
	tracks := Traces{}
	for j := range 20 {
		for _, id := range []string{"a", "b", "far"} {
			x := float64(j) * 20
			if id == "b" {
				if j >= 8 && j < 12 {
					continue
				}
				x += 10
			}
			if id == "far" {
				x += 400
			}
			tracks[id] = append(tracks[id], v1.CleanPosition{XM: x, MeasuredMS: start + int64(j)*15000})
		}
	}
	got := Encounters(Snapshot{}, tracks, r)
	if len(got) != 2 || got[0].Kind != "moving" || got[0].PhoneA != "a" || got[0].PhoneB != "b" || got[0].MedianDistanceM != 10 || got[0].EndMS != start+120_000 || got[1].StartMS != start+180_000 {
		t.Fatalf("bad episodes: %+v", got)
	}
	s := Snapshot{Visits: []v1.Visit{{PhoneID: "a", StartMS: start}, {PhoneID: "b", StartMS: start, XM: 35}}}
	if e := Encounters(s, tracks, r); len(e) != 2 || e[0].Kind != "stationary" {
		t.Fatal("missing visit overlap")
	}
	s.Visits[1].XM = 35.1
	if len(Encounters(s, tracks, r)) != 0 {
		t.Fatal("joined distant stops")
	}
}

func TestInterpolation(t *testing.T) {
	for _, gap := range []int64{45_000, 45_001} {
		rows := []v1.CleanPosition{{MeasuredMS: 1}, {MeasuredMS: gap + 1, XM: 45}}
		i := 0
		if sample(rows, &i, 0, 45_000).ms != 0 {
			t.Fatal("extrapolated")
		}
		p := sample(rows, &i, 15001, 45_000)
		if gap == 45000 && p.x != 15 || gap > 45000 && p.ms != 0 {
			t.Fatal("gap threshold")
		}
	}
}

func TestStationaryGapIsNotTravel(t *testing.T) {
	day := history(t, "2026-03-02").day
	s := Snapshot{Visits: []v1.Visit{{PhoneID: "a", EndMS: new(int64(1000))}, {PhoneID: "a", StartMS: 400000}}}
	tracks := Traces{"a": {{MeasuredMS: 1000}}}
	if trips, _ := Trips(s, tracks, day, configs.BaselineMobility()); len(trips) != 0 {
		t.Fatal("gap at same place became a trip")
	}
	s.Visits[1].XM = 200
	if trips, _ := Trips(s, tracks, day, configs.BaselineMobility()); len(trips) != 1 {
		t.Fatal("lost incomplete trip to another place")
	}
}
