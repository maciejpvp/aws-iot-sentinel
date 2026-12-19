package population

import (
	"math"
	"slices"
	"strings"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/telemetry"
)

type POI struct {
	ID, Name, Kind string
	Lon, Lat       float64
}
type Cohort struct {
	Name           string
	MinAge, MaxAge int
	Moving         bool
}

var Cohorts = map[string]Cohort{
	"moving": {Name: "Przemieszczenie ≥ 100 m", Moving: true},
	"young":  {Name: "18–44 lata", MinAge: 18, MaxAge: 44},
	"older":  {Name: "45–120 lat", MinAge: 45, MaxAge: 120},
	"middle": {Name: "30–59 lat", MinAge: 30, MaxAge: 59},
}

type Context struct{ Place, Origin string }
type Flow struct {
	From, To, Movement string
	Count              int
}
type ContextIndex map[int64]map[string]Context

// nearbyPoint uses the same OSM centres and distance limit for tracks and stops.
type nearbyPoint struct {
	x, y float64
	id   string
}

func nearbyIndex(places []POI) func(float64, float64) nearbyPoint {
	grid := map[Location][]nearbyPoint{}
	for _, p := range places {
		x, y := telemetry.Project(p.Lat, p.Lon, configs.Baseline())
		l := Cell(x, y)
		for i := -1; i <= 1; i++ {
			for j := -1; j <= 1; j++ {
				k := Location{l.X + i, l.Y + j}
				grid[k] = append(grid[k], nearbyPoint{x, y, p.ID})
			}
		}
	}
	return func(x, y float64) nearbyPoint {
		best := 80.
		var target nearbyPoint
		for _, q := range grid[Cell(x, y)] {
			if d := math.Hypot(q.x-x, q.y-y); d < best {
				best = d
				target = q
			}
		}
		return target
	}
}

// A proximity episode requires five consecutive minutes within 80 m of one OSM centre.
func (v View) Enrich(places []POI) map[string]POI {
	nearby := nearbyIndex(places)
	used := map[string]bool{}
	for h, tracks := range v.Tracks {
		v.Index[h] = map[string]Context{}
		for id, ps := range tracks {
			if len(ps) == 0 {
				continue
			}
			c := Context{Origin: Cell(float64(ps[0][1])/10, float64(ps[0][2])/10).Region()}
			var since, prev int64
			var target nearbyPoint
			for _, p := range ps {
				x, y := float64(p[1])/10, float64(p[2])/10
				if target.id == "" || p[0]-prev > 45000 || math.Hypot(target.x-x, target.y-y) > 80 {
					since = p[0]
					target = nearby(x, y)
				}
				prev = p[0]
				if target.id != "" && p[0]-since >= 300000 {
					c.Place = target.id
					used[c.Place] = true
					break
				}
			}
			v.Index[h][id] = c
		}
	}
	result := map[string]POI{}
	for _, p := range places {
		if used[p.ID] {
			result[p.ID] = p
		}
	}
	return result
}
func flows(counts map[Flow]int) []Flow {
	list := []Flow{}
	for k, n := range counts {
		if n >= 2 {
			k.Count = n
			list = append(list, k)
		}
	}
	slices.SortFunc(list, func(a, b Flow) int {
		if a.Count != b.Count {
			return b.Count - a.Count
		}
		return strings.Compare(a.From+a.To+a.Movement, b.From+b.To+b.Movement)
	})
	return list
}
