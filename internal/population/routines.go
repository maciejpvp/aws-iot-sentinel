package population

import (
	"context"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

// Departure comes from the same published departures as the individual profile.
type Departure struct {
	v1.Trip
	Origin      string `json:"origin"`
	Destination string `json:"destination"`
	Decision    *int64 `json:"decision_ms"`
}

type Routines struct {
	Size                                                            int
	Visits, Minutes, Trips, Kilometres, TripMinutes, Routes, Places *float64
	Exit, WeekdayExit, WeekendExit, Return                          *float64
	Departures                                                      [24]*float64
	ByDay                                                           [7]*float64
	Areas                                                           map[string]AreaVisits
}

type AreaVisits struct {
	Visits  int
	Minutes float64
	People  int
}

// Average the observations per owner before combining owners.
type mean struct {
	sum float64
	n   int
}

func (m *mean) add(v float64) { m.sum += v; m.n++ }
func (m *mean) include(other mean) {
	if other.n > 0 {
		m.add(other.sum / float64(other.n))
	}
}
func (m mean) visible() *float64 {
	if m.n < Minimum {
		return nil
	}
	v := m.sum / float64(m.n)
	return &v
}

func (a Activity) Overview(ctx context.Context, view View, q ActivityQuery, cells []ActivityCell, from, until int64, zone *time.Location) (*Analysis, error) {
	ids := a.members[q.Segment]
	if len(ids) < Minimum {
		return nil, invalidGroup
	}
	if !allCategories(q.Root) {
		// Only previously published cells can qualify an owner for a saved visit filter.
		included := map[int]bool{}
		for _, c := range cells {
			for _, id := range c.owners {
				included[id] = true
			}
		}
		if len(included) < Minimum || small(len(ids)-len(included)) {
			return nil, nil
		}
		selected := make([]int, 0, len(included))
		for _, id := range ids {
			if included[id] {
				selected = append(selected, id)
			}
		}
		ids = selected
	}
	phones := map[string]bool{}
	for _, i := range ids {
		phones[a.residents[i].Phone] = true
	}
	routines, err := a.routines(ctx, ids, from, until, zone)
	if err != nil {
		return nil, err
	}
	result := view.Analyze(Filter{Members: phones, From: from, Until: until}, zone)
	result.Routines = routines
	return &result, nil
}

func (a Activity) Discovered(ctx context.Context, members map[string]bool, from, until int64, zone *time.Location) (*Routines, error) {
	var ids []int
	for i, r := range a.residents {
		if members[r.Phone] {
			ids = append(ids, i)
		}
	}
	if len(ids) < Minimum || small(len(a.residents)-len(ids)) {
		return nil, nil
	}
	return a.routines(ctx, ids, from, until, zone)
}

func (a Activity) routines(ctx context.Context, ids []int, from, until int64, zone *time.Location) (*Routines, error) {
	var trips, visits, stops, minutes, distance, duration, routes, exit, workday, weekend, arrival mean
	var starts [24]mean
	var days [7]mean
	areas := map[string]AreaVisits{}
	for _, i := range ids {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		p := a.residents[i]
		var dwell, km, travel mean
		places, seen := map[string]bool{}, map[string]bool{}
		for _, v := range p.Visits {
			if v.IsOpen || v.PlaceID == nil || v.EndMS == nil || v.StartMS >= until || *v.EndMS <= from {
				continue
			}
			ms := min(until, *v.EndMS) - max(from, v.StartMS)
			if ms <= 0 {
				continue
			}
			dwell.add(float64(ms) / 60000)
			places[*v.PlaceID] = true
			if v.StartMS < from {
				continue
			}
			name := Cell(v.XM, v.YM).Region()
			row := areas[name]
			row.Visits++
			row.Minutes += float64(ms) / 60000
			if !seen[name] {
				row.People++
				seen[name] = true
			}
			areas[name] = row
		}
		if dwell.n > 0 {
			visits.add(float64(dwell.n))
		}
		if len(places) > 0 {
			stops.add(float64(len(places)))
		}
		minutes.include(dwell)
		first, last := map[string]time.Time{}, map[string]time.Time{}
		var hourly [24]int
		var daily [7]int
		directions := map[[2]string]string{}
		repeats := 0
		for _, t := range p.Trips {
			if t.StartMS < from || t.StartMS >= until || t.EndMS <= t.StartMS {
				continue
			}
			start := time.UnixMilli(t.StartMS).In(zone)
			date := start.Format(time.DateOnly)
			hourly[start.Hour()]++
			daily[(int(start.Weekday())+6)%7]++
			travel.add(float64(t.EndMS-t.StartMS) / 60000)
			km.add(t.DistanceM / 1000)
			if t.Origin != "" && t.Destination != "" {
				direction := [2]string{t.Origin, t.Destination}
				if day, ok := directions[direction]; !ok {
					directions[direction] = date
				} else if day != "" && day != date {
					repeats++
					directions[direction] = ""
				}
			}
			if p.Home == "" {
				continue
			}
			if t.Origin == p.Home && t.Decision != nil && (first[date].IsZero() || start.Before(first[date])) {
				first[date] = start
			}
			if t.Destination == p.Home && t.EndMS < until {
				end := time.UnixMilli(t.EndMS).In(zone)
				key := end.Format(time.DateOnly)
				if end.After(last[key]) {
					last[key] = end
				}
			}
		}
		if travel.n > 0 {
			trips.add(float64(travel.n))
		}
		if repeats > 0 {
			routes.add(float64(repeats))
		}
		duration.include(travel)
		distance.include(km)
		var all, wd, we, back mean
		for _, t := range first {
			value := float64(t.Hour()*60 + t.Minute())
			all.add(value)
			if t.Weekday() == time.Sunday || t.Weekday() == time.Saturday {
				we.add(value)
			} else {
				wd.add(value)
			}
		}
		for _, t := range last {
			back.add(float64(t.Hour()*60 + t.Minute()))
		}
		exit.include(all)
		workday.include(wd)
		weekend.include(we)
		arrival.include(back)
		for j, n := range hourly {
			if n > 0 {
				starts[j].add(float64(n))
			}
		}
		for j, n := range daily {
			if n > 0 {
				days[j].add(float64(n))
			}
		}
	}
	size := len(ids)
	for name, row := range areas {
		if row.People < Minimum || small(size-row.People) {
			delete(areas, name)
		}
	}
	perPerson := func(m mean) *float64 {
		if m.n < Minimum {
			return nil
		}
		value := m.sum / float64(size)
		return &value
	}
	r := &Routines{
		Size: size, Areas: areas, Visits: perPerson(visits), Places: perPerson(stops), Minutes: minutes.visible(),
		Trips: perPerson(trips), TripMinutes: duration.visible(), Kilometres: distance.visible(), Routes: perPerson(routes),
		Exit: exit.visible(), WeekdayExit: workday.visible(), WeekendExit: weekend.visible(), Return: arrival.visible(),
	}
	for j, m := range starts {
		r.Departures[j] = perPerson(m)
	}
	for j, m := range days {
		r.ByDay[j] = perPerson(m)
	}
	return r, nil
}
