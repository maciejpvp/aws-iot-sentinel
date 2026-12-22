// Package discovery identifies weekly communities in a verified synthetic registry.
package discovery

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math/bits"
	"slices"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

const hour int64 = 3600000

var ErrInvalid = errors.New("invalid discovery input")

type Coverage struct {
	Phone string `json:"phone_id"`
	Hour  int64  `json:"hour_ms"`
	Mask  uint64 `json:"mask"`
}
type masks map[string]map[int64]uint64
type pair struct{ a, b string }
type minutes struct{ moving, stopped, excluded uint64 }
type evidence struct {
	hours map[int64]minutes
	ids   []string
}

func (m masks) common(p pair, at int64) uint64 { return m[p.a][at] & m[p.b][at] }
func (m masks) observed(p pair, w v1.DiscoveryWeek) int {
	n := 0
	for h := w.From; h < w.Until; h += hour {
		n += bits.OnesCount64(m.common(p, h))
	}
	return n
}

func Build(ctx context.Context, d v1.Discovery, start, end time.Time, devices map[string]v1.Device, rows []Coverage, episodes []v1.Encounter) (*v1.Discovery, error) {
	if d.Rules.Days < 1 || d.Rules.CoverageMinutes < 1 || d.Rules.Minutes < 1 || d.Rules.Crowd < 1 || d.Rules.Jaccard <= 0 || d.Rules.Jaccard > 1 || !end.After(start) || d.Cutoff < end.UnixMilli() {
		return nil, ErrInvalid
	}
	d.Version = 1
	d.Zone = start.Location().String()
	d.Weeks = []v1.DiscoveryWeek{}
	coverage := masks{}
	for _, row := range rows {
		id := devices[row.Phone].Owner.ID
		if id == "" || row.Hour%hour != 0 || row.Mask == 0 || row.Mask>>60 != 0 {
			return nil, ErrInvalid
		}
		if coverage[id] == nil {
			coverage[id] = map[int64]uint64{}
		}
		coverage[id][row.Hour] |= row.Mask
	}
	if len(rows) == 0 {
		return nil, ErrInvalid
	}
	for _, e := range episodes {
		if devices[e.PhoneA].Owner.ID == "" || devices[e.PhoneB].Owner.ID == "" || e.StartMS >= e.EndMS || e.EncounterID == "" || (e.Kind != "moving" && e.Kind != "stationary") {
			return nil, ErrInvalid
		}
	}
	for start.Weekday() != time.Monday {
		start = start.AddDate(0, 0, 1)
	}
	var prev v1.DiscoveryWeek
	for next := start.AddDate(0, 0, 7); !next.After(end); next = start.AddDate(0, 0, 7) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		w := v1.DiscoveryWeek{Start: start.Format(time.DateOnly), From: start.UnixMilli(), Until: next.UnixMilli(), Rejected: map[string]int{}}
		pairs := map[pair]*evidence{}
		for _, e := range episodes {
			lo, hi := max(e.StartMS, w.From), min(e.EndMS, w.Until)
			a, b := devices[e.PhoneA].Owner.ID, devices[e.PhoneB].Owner.ID
			if a == b || hi <= lo {
				continue
			}
			p := pair{min(a, b), max(a, b)}
			ev := pairs[p]
			if ev == nil {
				ev = &evidence{hours: map[int64]minutes{}}
				pairs[p] = ev
			}
			used := false
			for ms := lo; ms < hi; ms += 60000 {
				h := ms / hour * hour
				bit := coverage.common(p, h) & (uint64(1) << ((ms - h) / 60000))
				if bit == 0 {
					continue
				}
				m := ev.hours[h]
				if e.CrowdP50 >= float64(d.Rules.Crowd) {
					m.excluded |= bit
				} else {
					used = true
					if e.Kind == "moving" {
						m.moving |= bit
					} else {
						m.stopped |= bit
					}
				}
				ev.hours[h] = m
			}
			if used {
				ev.ids = append(ev.ids, e.EncounterID)
			}
		}
		for p, ev := range pairs {
			edge := v1.Connection{A: p.a, B: p.b, Observed: coverage.observed(p, w)}
			days := map[int]bool{}
			for h, m := range ev.hours {
				accepted := m.moving | m.stopped
				edge.Excluded += bits.OnesCount64(m.excluded &^ accepted)
				if accepted == 0 {
					continue
				}
				days[time.UnixMilli(h).In(start.Location()).YearDay()] = true
				edge.Minutes += bits.OnesCount64(accepted)
				edge.Moving += bits.OnesCount64(m.moving)
				edge.Stationary += bits.OnesCount64(m.stopped &^ m.moving)
			}
			edge.Days = len(days)
			switch {
			case edge.Observed < d.Rules.CoverageMinutes:
				w.Rejected["coverage"]++
			case edge.Minutes == 0 && edge.Excluded > 0:
				w.Rejected["crowd"]++
			case edge.Days < d.Rules.Days:
				w.Rejected["days"]++
			case edge.Minutes < d.Rules.Minutes:
				w.Rejected["minutes"]++
			default:
				slices.Sort(ev.ids)
				edge.Episodes = slices.Compact(ev.ids)
				w.Edges = append(w.Edges, edge)
			}
		}
		slices.SortFunc(w.Edges, func(a, b v1.Connection) int { return cmp.Or(cmp.Compare(a.A, b.A), cmp.Compare(a.B, b.B)) })
		w.Groups = clusters(w.Edges)
		match(&w, prev, d.Rules, coverage)
		d.Weeks = append(d.Weeks, w)
		prev = w
		start = next
	}
	return &d, nil
}

// Unite edges of each triangle. A vertex shared by two triangles alone never joins them.
func clusters(edges []v1.Connection) []v1.Community {
	adj := map[string]map[string]int{}
	parent := make([]int, len(edges))
	for i, e := range edges {
		if adj[e.A] == nil {
			adj[e.A] = map[string]int{}
		}
		adj[e.A][e.B] = i
		parent[i] = i
	}
	root := func(i int) int {
		for i != parent[i] {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	for i, e := range edges {
		for c, j := range adj[e.B] {
			if k, ok := adj[e.A][c]; ok {
				r := root(i)
				parent[root(j)] = r
				parent[root(k)] = r
			}
		}
	}
	sets := map[int][]int{}
	for i := range edges {
		r := root(i)
		sets[r] = append(sets[r], i)
	}
	groups := []v1.Community{}
	for _, ids := range sets {
		if len(ids) < 3 {
			continue
		}
		members := map[string]bool{}
		for _, i := range ids {
			members[edges[i].A] = true
			members[edges[i].B] = true
		}
		groups = append(groups, v1.Community{Kind: "co_presence", Members: slices.Sorted(maps.Keys(members)), Edges: ids})
	}
	slices.SortFunc(groups, func(a, b v1.Community) int { return slices.Compare(a.Edges, b.Edges) })
	return groups
}

func match(w *v1.DiscoveryWeek, prev v1.DiscoveryWeek, r v1.DiscoveryRules, c masks) {
	successors := map[string]int{}
	for i, g := range w.Groups {
		for _, old := range prev.Groups {
			common := 0
			for _, id := range g.Members {
				if _, ok := slices.BinarySearch(old.Members, id); ok {
					common++
				}
			}
			if float64(common)/float64(len(g.Members)+len(old.Members)-common) >= r.Jaccard {
				w.Groups[i].Previous = append(w.Groups[i].Previous, old.ID)
				successors[old.ID]++
			}
		}
	}
	for i, g := range w.Groups {
		if len(g.Previous) == 1 && successors[g.Previous[0]] == 1 {
			w.Groups[i].ID = g.Previous[0]
			continue
		}
		raw, _ := json.Marshal([]any{"co_presence_v1", r, w.Start, g.Members})
		w.Groups[i].ID = fmt.Sprintf("g%x", sha256.Sum256(raw))[:17]
	}
	uncertain := map[string]bool{}
	for _, old := range prev.Groups {
		for _, id := range old.Edges {
			edge := prev.Edges[id]
			if c.observed(pair{edge.A, edge.B}, *w) < r.CoverageMinutes {
				uncertain[old.ID] = true
				break
			}
		}
	}
	w.Uncertain = slices.Sorted(maps.Keys(uncertain))
}
