package dashboard

import (
	"cmp"
	"encoding/json"
	"slices"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/mobility"
)

type trip struct {
	v1.Trip
	Origin      string `json:"origin"`
	Destination string `json:"destination"`
}
type stay struct {
	PlaceID      string `json:"place_id"`
	StartMS      int64  `json:"start_ms"`
	EndMS        int64  `json:"end_ms"`
	ClippedStart bool   `json:"clipped_start,omitempty"`
	ClippedEnd   bool   `json:"clipped_end,omitempty"`
}
type evidence struct {
	ID    string `json:"source_id"`
	End   int64  `json:"end_ms"`
	From  int64  `json:"review_start_ms"`
	Until int64  `json:"review_end_ms"`
}
type recurring struct {
	Origin, Destination string
	Days, Trips         int
	First               int64
}

func deviceHistory(files map[string]json.RawMessage, ref phoneRef, from, until int64, zone *time.Location, geo *geocoder) (map[string]any, error) {
	var profile struct {
		Path        string           `json:"evidence_path"`
		Places      []map[string]any `json:"places"`
		Predictions []map[string]any `json:"predictions"`
		Home, Work  json.RawMessage
	}
	var events struct {
		Trips      []trip         `json:"trips"`
		Encounters []v1.Encounter `json:"encounters"`
		Visits     []v1.Visit     `json:"visits"`
	}
	var proof struct {
		Items []evidence `json:"items"`
	}
	for key, dst := range map[string]any{ref.Profile: &profile, ref.Events: &events} {
		if err := json.Unmarshal(files[key], dst); err != nil {
			return nil, err
		}
	}
	if err := json.Unmarshal(files[profile.Path], &proof); err != nil {
		return nil, err
	}
	type pair struct {
		A        string  `json:"phone_a"`
		B        string  `json:"phone_b"`
		Episodes int     `json:"episodes"`
		Together float64 `json:"together_s"`
		Moving   float64 `json:"moving_s"`
	}
	pairs := map[[2]string]*pair{}
	encounters := []v1.Encounter{}
	for _, a := range events.Encounters {
		a.StartMS = max(from, a.StartMS)
		a.EndMS = min(until, a.EndMS)
		if a.StartMS >= a.EndMS {
			continue
		}
		encounters = append(encounters, a)
		key := [2]string{a.PhoneA, a.PhoneB}
		if pairs[key] == nil {
			pairs[key] = &pair{A: a.PhoneA, B: a.PhoneB}
		}
		p := pairs[key]
		p.Episodes++
		duration := float64(a.EndMS-a.StartMS) / 1000
		p.Together += duration
		if a.Kind == "moving" {
			p.Moving += duration
		}
	}
	together := []*pair{}
	for _, p := range pairs {
		together = append(together, p)
	}
	slices.SortFunc(together, func(a, b *pair) int {
		return cmp.Or(cmp.Compare(b.Together, a.Together), cmp.Compare(a.A, b.A), cmp.Compare(a.B, b.B))
	})
	active := map[string]bool{}
	totals := map[string]*v1.Place{}
	last := map[string]int32{}
	counts := map[string]int{}
	stays := []stay{}
	for _, v := range events.Visits {
		if v.PlaceID != nil && v.StartMS < until && (v.EndMS == nil || *v.EndMS > from) {
			id := *v.PlaceID
			active[id] = true
			if v.EndMS != nil {
				if totals[id] == nil {
					totals[id] = &v1.Place{}
				}
				start, end := max(from, v.StartMS), min(until, *v.EndMS)
				stays = append(stays, stay{id, start, end, start > v.StartMS, end < *v.EndMS})
				last[id] = mobility.AccumulateVisit(totals[id], start, end, last[id], zone)
				counts[id]++
			}
		}
	}
	trips := []trip{}
	selected := map[string]bool{}
	routes := map[[2]string]*recurring{}
	days := map[[3]string]bool{}
	for _, t := range events.Trips {
		if t.StartMS >= until || t.EndMS <= from {
			continue
		}
		trips = append(trips, t)
		selected[t.FromVisitID] = true
		active[t.Origin] = true
		active[t.Destination] = true
		if t.Origin == "" || t.Destination == "" || t.StartMS < from {
			continue
		}
		k := [2]string{t.Origin, t.Destination}
		if routes[k] == nil {
			routes[k] = &recurring{Origin: t.Origin, Destination: t.Destination, First: t.StartMS}
		}
		r := routes[k]
		r.Trips++
		r.First = min(r.First, t.StartMS)
		day := [3]string{t.Origin, t.Destination, time.UnixMilli(t.StartMS).In(zone).Format(time.DateOnly)}
		if !days[day] {
			days[day] = true
			r.Days++
		}
	}
	repeats := []recurring{}
	for _, r := range routes {
		if r.Days >= 2 {
			repeats = append(repeats, *r)
		}
	}
	slices.SortFunc(repeats, func(a, b recurring) int { return int(a.First - b.First) })
	items := []evidence{}
	for _, e := range proof.Items {
		e.From = max(e.From, from)
		e.Until = min(e.Until, until)
		if selected[e.ID] && e.From < e.Until {
			items = append(items, e)
		}
	}
	predictions := slices.DeleteFunc(profile.Predictions, func(p map[string]any) bool {
		ms, _ := p["decision_ms"].(float64)
		return int64(ms) < from || int64(ms) >= until
	})
	labels := map[string]label{}
	for _, p := range predictions {
		if id, ok := p["candidate_id"].(string); ok {
			labels[id] = label{}
		}
	}
	for _, p := range profile.Places {
		id, _ := p["place_id"].(string)
		_, predicted := labels[id]
		if !active[id] && !predicted {
			continue
		}
		lon, xok := p["lon_deg"].(float64)
		lat, yok := p["lat_deg"].(float64)
		radius, ok := p["radius_p90_m"].(float64)
		if !ok {
			radius = -1
		}
		if xok && yok && lon >= -74.045 && lon <= -73.925 && lat >= 40.712 && lat <= 40.797 {
			labels[id] = geo.reverse(project(lon, lat), radius)
		}
	}
	places := slices.DeleteFunc(profile.Places, func(p map[string]any) bool { id, _ := p["place_id"].(string); return !active[id] })
	for _, p := range places {
		id, _ := p["place_id"].(string)
		p["visits"], p["visit_days"], p["dwell_s"] = counts[id], 0, 0
		if t := totals[id]; t != nil {
			p["visit_days"], p["dwell_s"] = t.VisitDays, t.DwellS
		}
	}
	return map[string]any{
		"profile":  map[string]any{"labels": labels, "places": places, "home": profile.Home, "work": profile.Work, "predictions": predictions},
		"events":   map[string]any{"visits": stays, "trips": trips, "pairs": together, "encounters": encounters, "recurring": repeats},
		"evidence": items,
	}, nil
}
