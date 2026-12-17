package mobility

import (
	"cmp"
	"fmt"
	"maps"
	"math"
	"slices"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type frame struct {
	positions [4]point
	stop      *v1.Visit
}
type pair struct{ a, b string }
type episode struct {
	start, end        int64
	kind              string
	samples           int
	distances, crowds []float64
}

func sample(rows []v1.CleanPosition, i *int, ms, maxGap int64) point {
	for *i < len(rows) && rows[*i].MeasuredMS < ms {
		*i++
	}
	if *i == len(rows) {
		return point{}
	}
	b := rows[*i]
	if b.MeasuredMS == ms {
		return point{ms, b.XM, b.YM}
	}
	if *i == 0 {
		return point{}
	}
	a := rows[*i-1]
	if b.MeasuredMS-a.MeasuredMS > maxGap {
		return point{}
	}
	f := float64(ms-a.MeasuredMS) / float64(b.MeasuredMS-a.MeasuredMS)
	return point{ms, a.XM + (b.XM-a.XM)*f, a.YM + (b.YM-a.YM)*f}
}

func match(a, b frame, r configs.MobilityRules) (string, []float64) {
	var distances []float64
	var a0, b0, a1, b1 point
	for i, p := range a.positions {
		q := b.positions[i]
		if p.ms == 0 || q.ms == 0 {
			continue
		}
		if len(distances) == 0 {
			a0, b0 = p, q
		}
		a1, b1 = p, q
		distances = append(distances, distance(p, q))
	}
	if len(distances) < 3 {
		return "", nil
	}
	if a.stop != nil && b.stop != nil {
		if math.Hypot(a.stop.XM-b.stop.XM, a.stop.YM-b.stop.YM) <= r.PairRadiusM {
			return "stationary", distances
		}
		return "", nil
	}
	if a.stop != nil || b.stop != nil || median(distances) > r.PairRadiusM {
		return "", nil
	}
	da, db := distance(a0, a1), distance(b0, b1)
	if da == 0 || db == 0 || math.Abs(da-db)*1000/float64(a1.ms-a0.ms) > r.MaxSpeedDelta {
		return "", nil
	}
	cosine := ((a1.x-a0.x)*(b1.x-b0.x) + (a1.y-a0.y)*(b1.y-b0.y)) / (da * db)
	if cosine < math.Cos(r.MaxAngleDeg*math.Pi/180) {
		return "", nil
	}
	return "moving", distances
}

// Encounters joins all phones after sharding, using only nearby cells to
// propose pairs. Missing samples break continuity instead of extending a track.
func Encounters(s Snapshot, tracks Traces, r configs.MobilityRules) []v1.Encounter {
	ids := slices.Sorted(maps.Keys(tracks))
	visits := map[string][]v1.Visit{}
	for _, v := range s.Visits {
		visits[v.PhoneID] = append(visits[v.PhoneID], v)
	}
	var start, end int64
	for _, rows := range tracks {
		if len(rows) == 0 {
			continue
		}
		if start == 0 || rows[0].MeasuredMS < start {
			start = rows[0].MeasuredMS
		}
		end = max(end, rows[len(rows)-1].MeasuredMS)
	}
	var out []v1.Encounter
	active := map[pair]*episode{}
	closePair := func(k pair, e *episode) {
		if e.end-e.start < 2*minuteMS {
			return
		}
		out = append(out, v1.Encounter{EncounterID: fmt.Sprintf("E%d-%s-%s-%d", len(k.a), k.a, k.b, e.start), PhoneA: k.a, PhoneB: k.b,
			StartMS: e.start, EndMS: e.end, Kind: e.kind, MedianDistanceM: median(e.distances), CrowdP50: median(e.crowds),
			Coverage: float64(e.samples) * 15000 / float64(e.end-e.start)})
	}
	cursors := make([]int, len(ids))
	type cell struct{ x, y int }
	for ms := start / minuteMS * minuteMS; ms <= end; ms += minuteMS {
		frames := make(map[string]frame, len(ids))
		var grids [4]map[cell][]string
		for i := range grids {
			grids[i] = map[cell][]string{}
		}
		candidates := map[pair]bool{}
		nearby := map[string]int{}
		for i, id := range ids {
			var f frame
			vs := visits[id]
			for len(vs) > 0 && vs[0].EndMS != nil && *vs[0].EndMS <= ms {
				vs = vs[1:]
			}
			visits[id] = vs
			if len(vs) > 0 && vs[0].StartMS <= ms && (vs[0].EndMS == nil || *vs[0].EndMS >= ms+minuteMS) {
				f.stop = &vs[0]
			}
			for j, grid := range grids {
				p := sample(tracks[id], &cursors[i], ms+int64(j)*15000, r.MaxInterpolationMS)
				if p.ms == 0 {
					continue
				}
				f.positions[j] = p
				x, y := p.x, p.y
				if f.stop != nil {
					x, y = f.stop.XM, f.stop.YM
				}
				c := cell{int(math.Floor(x / 50)), int(math.Floor(y / 50))}
				for dx := -1; dx <= 1; dx++ {
					for dy := -1; dy <= 1; dy++ {
						for _, other := range grid[cell{c.x + dx, c.y + dy}] {
							k := pair{other, id}
							if !candidates[k] && distance(p, frames[other].positions[j]) <= 50 {
								nearby[id]++
								nearby[other]++
							}
							candidates[k] = true
						}
					}
				}
				grid[c] = append(grid[c], id)
			}
			frames[id] = f
		}
		for k := range candidates {
			kind, d := match(frames[k.a], frames[k.b], r)
			if kind == "" {
				continue
			}
			e := active[k]
			if e == nil || e.kind != kind {
				if e != nil {
					closePair(k, e)
				}
				e = &episode{start: ms, kind: kind}
				active[k] = e
			}
			e.end = ms + minuteMS
			e.samples += len(d)
			e.distances = append(e.distances, d...)
			e.crowds = append(e.crowds, float64(max(0, max(nearby[k.a], nearby[k.b])-1)))
		}
		for k, e := range active {
			if e.end <= ms {
				closePair(k, e)
				delete(active, k)
			}
		}
	}
	for k, e := range active {
		closePair(k, e)
	}
	slices.SortFunc(out, func(a, b v1.Encounter) int {
		return cmp.Or(cmp.Compare(a.StartMS, b.StartMS), cmp.Compare(a.EncounterID, b.EncounterID))
	})
	return out
}
