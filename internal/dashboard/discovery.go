package dashboard

import (
	"maps"
	"net/http"
	"net/url"
	"slices"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

type catalogWeek struct {
	Window  v1.DiscoveryWeek
	ByID    map[string]v1.Community
	ByOwner map[string][]v1.Community
}
type catalog struct {
	Weeks   map[string]catalogWeek
	Proof   map[string]v1.Encounter
	Release string
}

func indexDiscovery(d *v1.Discovery, devices map[string]v1.Device, proof map[string]v1.Encounter) (catalog, error) {
	c := catalog{Weeks: map[string]catalogWeek{}, Proof: proof}
	if d == nil {
		return c, nil
	}
	zone, err := time.LoadLocation(d.Zone)
	if err != nil || d.Version != 1 || d.Release == "" {
		return c, jobs.ErrInvalid
	}
	c.Release = d.Release
	people := map[string]bool{}
	for _, dev := range devices {
		people[dev.Owner.ID] = true
	}
	prev := catalogWeek{}
	for _, w := range d.Weeks {
		start := time.UnixMilli(w.From).In(zone)
		if start.Weekday() != time.Monday || start.Format(time.DateOnly) != w.Start || start.AddDate(0, 0, 7).UnixMilli() != w.Until || w.Until > d.Cutoff || prev.Window.Until != 0 && w.From != prev.Window.Until {
			return c, jobs.ErrInvalid
		}
		idx := catalogWeek{w, map[string]v1.Community{}, map[string][]v1.Community{}}
		for _, e := range w.Edges {
			if e.A >= e.B || !people[e.A] || !people[e.B] || e.Minutes <= 0 || e.Minutes > e.Observed || len(e.Episodes) == 0 {
				return c, jobs.ErrInvalid
			}
			for _, id := range e.Episodes {
				ep, ok := proof[id]
				a, b := devices[ep.PhoneA].Owner.ID, devices[ep.PhoneB].Owner.ID
				if !ok || ep.StartMS >= w.Until || ep.EndMS <= w.From || min(a, b) != e.A || max(a, b) != e.B {
					return c, jobs.ErrInvalid
				}
			}
		}
		for _, g := range w.Groups {
			if g.ID == "" || idx.ByID[g.ID].ID != "" || g.Kind != "co_presence" || len(g.Members) < 3 || len(g.Edges) < 3 {
				return c, jobs.ErrInvalid
			}
			members := map[string]bool{}
			for _, id := range g.Members {
				if !people[id] || members[id] {
					return c, jobs.ErrInvalid
				}
				members[id] = true
				idx.ByOwner[id] = append(idx.ByOwner[id], g)
			}
			for _, id := range g.Previous {
				if prev.ByID[id].ID == "" {
					return c, jobs.ErrInvalid
				}
			}
			touched := map[string]bool{}
			for i, j := range g.Edges {
				if j < 0 || j >= len(w.Edges) || i > 0 && j <= g.Edges[i-1] {
					return c, jobs.ErrInvalid
				}
				e := w.Edges[j]
				if !members[e.A] || !members[e.B] {
					return c, jobs.ErrInvalid
				}
				touched[e.A], touched[e.B] = true, true
			}
			if len(touched) != len(members) {
				return c, jobs.ErrInvalid
			}
			idx.ByID[g.ID] = g
		}
		c.Weeks[w.Start] = idx
		prev = idx
	}
	return c, nil
}

func (c catalog) serve(w http.ResponseWriter, r *http.Request) {
	if c.Release == "" {
		http.NotFound(w, r)
		return
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil || !q.Has("week") || q.Has("person_id") && q.Has("group_id") {
		http.Error(w, "invalid discovery query", 400)
		return
	}
	for k, vs := range q {
		if len(vs) != 1 || vs[0] == "" || !slices.Contains([]string{"week", "person_id", "group_id", "release"}, k) {
			http.Error(w, "invalid discovery filter", 400)
			return
		}
	}
	idx, ok := c.Weeks[q.Get("week")]
	if !ok || q.Has("release") && q.Get("release") != c.Release {
		http.NotFound(w, r)
		return
	}
	out := idx.Window
	out.Edges = nil
	proof := map[string]v1.Encounter{}
	if id := q.Get("person_id"); id != "" {
		out.Groups = idx.ByOwner[id]
	}
	edges := map[int]v1.Connection{}
	if id := q.Get("group_id"); id != "" {
		g, ok := idx.ByID[id]
		if !ok {
			http.NotFound(w, r)
			return
		}
		out.Groups = []v1.Community{g}
		for _, i := range g.Edges {
			edge := idx.Window.Edges[i]
			edges[i] = edge
			for _, ref := range edge.Episodes {
				proof[ref] = c.Proof[ref]
			}
		}
	}
	if out.Groups == nil {
		out.Groups = []v1.Community{}
	}
	type entry struct {
		Start     string
		Groups    []v1.Community
		Uncertain []string
	}
	history := []entry{}
	if q.Has("group_id") || q.Has("person_id") {
		for _, start := range slices.Sorted(maps.Keys(c.Weeks)) {
			h := c.Weeks[start]
			groups := []v1.Community{}
			if id := q.Get("person_id"); id != "" {
				groups = append(groups, h.ByOwner[id]...)
			} else {
				for _, g := range h.Window.Groups {
					if g.ID == q.Get("group_id") || slices.Contains(g.Previous, q.Get("group_id")) || slices.Contains(out.Groups[0].Previous, g.ID) {
						groups = append(groups, g)
					}
				}
			}
			history = append(history, entry{start, groups, h.Window.Uncertain})
		}
	}
	respond(w, struct {
		v1.DiscoveryWeek
		Connections map[int]v1.Connection
		Proof       map[string]v1.Encounter
		History     []entry
	}{out, edges, proof, history})
}
