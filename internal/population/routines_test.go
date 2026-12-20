package population

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func TestGroupOverview(t *testing.T) {
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	from := time.Date(2026, 1, 5, 0, 0, 0, 0, zone).UnixMilli()
	until := from + 7*24*Hour
	at := func(hour int64) int64 { return from + hour*Hour }
	travel := func(h int64, minutes int64) Departure {
		decision := at(h) + 100
		return Departure{Trip: v1.Trip{StartMS: at(h), EndMS: at(h) + minutes*60000, DistanceM: 2000}, Origin: "A", Destination: "B", Decision: &decision}
	}
	var park Location
	for i, r := range Regions {
		if r.Name == "Central Park" {
			park = Cell(centers[i].x, centers[i].y)
		}
	}
	group := PopulationGroup{Key: Key{Location: park, HourMS: from, Movement: "stationary"}}
	a := Activity{members: map[string][]int{}}
	end := at(3)
	id := "A"
	for i := range 21 {
		phone := fmt.Sprintf("testphone-%d", i)
		group.Members = append(group.Members, phone)
		r := Resident{Phone: phone, Home: id, Trips: []Departure{travel(8, 10), travel(168, 25)}}
		if i < 10 {
			r.Visits = []v1.Visit{{PlaceID: &id, StartMS: at(1), EndMS: &end, XM: float64(park.X * Side), YM: float64(park.Y * Side)}}
			r.Trips = append(r.Trips, travel(9, 40), travel(24+10, 40))
		}
		if i < Minimum-1 {
			r.Trips = append(r.Trips, travel(6*24+7, 10))
		}
		a.residents = append(a.residents, r)
		if i < 20 {
			a.members["age/45+"] = append(a.members["age/45+"], i)
		}
	}
	group.Count = len(group.Members)
	view := View{Start: from, End: until, Index: ContextIndex{}, Groups: []PopulationGroup{group}}
	q := ActivityQuery{Segment: "age/45+", Root: Condition{Field: "category", Op: "=", Value: json.RawMessage(`"Wszystkie"`)}}
	result, err := a.Overview(t.Context(), view, q, nil, from, until, zone)
	if err != nil {
		t.Fatal(err)
	}
	r := result.Routines
	if r.Size != 20 || result.Regions["Central Park"] != 20 || result.Series[0].Total != 20 || len(result.Related) > 0 {
		t.Fatal("unfiltered population on group map")
	}
	if r.Areas["Central Park"] != (AreaVisits{Visits: 10, People: 10, Minutes: 1200}) || *r.Visits != .5 || *r.Minutes != 120 || *r.Routes != .5 {
		t.Fatal("wrong area or denominator")
	}
	if *r.WeekdayExit != 510 || r.WeekendExit != nil || r.Departures[7] != nil || *r.Departures[8] != 1 || *r.TripMinutes != 17.75 {
		t.Fatal("first departure, per-person weighting or sparse hour")
	}
	encoded, err := json.Marshal(result)
	if err != nil || strings.Contains(string(encoded), "testphone-") {
		t.Fatal("group contains identifiers")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := a.Overview(ctx, view, q, nil, from, until, zone); err != context.Canceled {
		t.Fatal("cancellation ignored")
	}
	q.Root.Value = json.RawMessage(`"Park"`)
	cells := []ActivityCell{{owners: []int{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9}}}
	selected, err := a.Overview(t.Context(), view, q, cells, from, until, zone)
	if err != nil || selected == nil || selected.Routines.Size != 10 || selected.Regions["Central Park"] != 10 {
		t.Fatal("saved visit condition ignored")
	}
	cells[0].owners = append(cells[0].owners, 10)
	if x, _ := a.Overview(t.Context(), view, q, cells, from, until, zone); x != nil {
		t.Fatal("small complement")
	}
}
