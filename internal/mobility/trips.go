package mobility

import (
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

// Traces contains only reliable points visible at this snapshot's cutoff.
type Traces map[string][]v1.CleanPosition

type variant struct {
	route     v1.Route
	line      []point
	durations []float64
	days      map[int32]bool
}

func distance(a, b point) float64 { return math.Hypot(a.x-b.x, a.y-b.y) }

func resample(line []point, step float64) []point {
	out := []point{line[0]}
	left := step
	for i := 1; i < len(line); i++ {
		a, b := line[i-1], line[i]
		d := distance(a, b)
		for d >= left {
			a = point{x: a.x + (b.x-a.x)*left/d, y: a.y + (b.y-a.y)*left/d}
			out = append(out, a)
			d -= left
			left = step
		}
		left -= d
	}
	if distance(out[len(out)-1], line[len(line)-1]) > 0 {
		out = append(out, line[len(line)-1])
	}
	return out
}

// Discrete Fréchet distance with a single row of dynamic programming state.
func frechet(a, b []point) float64 {
	row := make([]float64, len(b)+1)
	for j := 1; j < len(row); j++ {
		row[j] = math.Inf(1)
	}
	for _, p := range a {
		diagonal := row[0]
		row[0] = math.Inf(1)
		for j, q := range b {
			prev := row[j+1]
			row[j+1] = max(distance(p, q), min(row[j], prev, diagonal))
			diagonal = prev
		}
	}
	return row[len(b)]
}

func segment(rows []v1.CleanPosition, start, end, gap int64) ([]point, float64, float64, bool) {
	i, _ := slices.BinarySearchFunc(rows, start, func(row v1.CleanPosition, t int64) int { return int(row.MeasuredMS - t) })
	var line []point
	var length float64
	lastMinute := int64(-1)
	seen := 0
	broken := false
	for ; i < len(rows) && rows[i].MeasuredMS < end; i++ {
		r := rows[i]
		p := point{r.MeasuredMS, r.XM, r.YM}
		if len(line) > 0 {
			prev := line[len(line)-1]
			if p.ms-prev.ms > gap {
				broken = true
			} else {
				length += distance(p, prev)
			}
		} else if p.ms-start > gap {
			broken = true
		}
		line = append(line, p)
		if p.ms/minuteMS != lastMinute {
			seen++
			lastMinute = p.ms / minuteMS
		}
	}
	broken = broken || len(line) < 2 || end-line[len(line)-1].ms > gap
	return line, length, float64(seen) / float64((end-1)/minuteMS-start/minuteMS+1), broken
}

func Trips(s Snapshot, tracks Traces, day Day, r configs.MobilityRules) ([]v1.Trip, []v1.Route) {
	var trips []v1.Trip
	var variants []*variant
	for i := 1; i < len(s.Visits); i++ {
		a, b := s.Visits[i-1], s.Visits[i]
		if a.PhoneID != b.PhoneID || a.EndMS == nil || *a.EndMS >= b.StartMS {
			continue
		}
		t := v1.Trip{TripID: "T" + a.VisitID, PhoneID: a.PhoneID, FromVisitID: a.VisitID, ToVisitID: b.VisitID, StartMS: *a.EndMS, EndMS: b.StartMS}
		line, d, c, broken := segment(tracks[a.PhoneID], t.StartMS, t.EndMS, r.MaxGapMS)
		// A reporting gap alone is no evidence of a round trip.
		if broken && math.Hypot(a.XM-b.XM, a.YM-b.YM) <= r.PlaceRadiusM && !slices.ContainsFunc(line, func(p point) bool { return math.Hypot(p.x-a.XM, p.y-a.YM) > r.PlaceRadiusM }) {
			continue
		}
		t.DistanceM, t.Coverage = d, c
		if !broken && c >= r.MinTripCoverage && a.PlaceID != nil && b.PlaceID != nil {
			path := resample(line, r.RouteStepM)
			var best *variant
			limit := r.RouteRadiusM
			for _, v := range variants {
				if v.route.PhoneID != a.PhoneID || v.route.FromPlaceID != *a.PlaceID || v.route.ToPlaceID != *b.PlaceID {
					continue
				}
				if distance(path[0], v.line[0]) > limit || distance(path[len(path)-1], v.line[len(v.line)-1]) > limit {
					continue
				}
				if delta := frechet(path, v.line); delta <= limit && (best == nil || delta < limit) {
					best = v
					limit = delta
				}
			}
			if best == nil {
				best = &variant{route: v1.Route{PhoneID: a.PhoneID, RouteID: fmt.Sprintf("R%d", t.StartMS), FromPlaceID: *a.PlaceID, ToPlaceID: *b.PlaceID, AsOfDate: calendarDate(day.Start), RepresentativeTripID: t.TripID}, line: path, days: map[int32]bool{}}
				variants = append(variants, best)
			}
			t.RouteID = new(best.route.RouteID)
			best.days[calendarDate(time.UnixMilli(t.StartMS).In(day.Start.Location()))] = true
			best.durations = append(best.durations, float64(t.EndMS-t.StartMS)/1000)
		}
		trips = append(trips, t)
	}
	var routes []v1.Route
	for _, v := range variants {
		v.route.DistinctDays = int64(len(v.days))
		v.route.TripCount = int64(len(v.durations))
		v.route.DurationP50S = median(v.durations)
		routes = append(routes, v.route)
	}
	return trips, routes
}
