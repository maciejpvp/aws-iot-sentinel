package simulator

import (
	"cmp"
	"encoding/json"
	"errors"
	"math"
	"slices"
)

type point [2]float64

func (a point) sub(b point) point        { return point{a[0] - b[0], a[1] - b[1]} }
func (a point) cross(b point) float64    { return a[0]*b[1] - a[1]*b[0] }
func (a point) distance(b point) float64 { return math.Hypot((a[0]-b[0])*84460, (a[1]-b[1])*111050) }
func (a point) mix(b point, f float64) point {
	return point{a[0] + (b[0]-a[0])*f, a[1] + (b[1]-a[1])*f}
}

type node struct {
	point
	edges []*node
}
type tree struct {
	end    *node
	next   map[*node]*node
	meters map[*node]float64
}

func routes(to *node) *tree {
	t := &tree{to, map[*node]*node{}, map[*node]float64{to: 0}}
	q := []*node{to}
	for len(q) > 0 {
		n := q[0]
		q = q[1:]
		for _, p := range n.edges {
			d := t.meters[n] + p.distance(n.point)
			if old, ok := t.meters[p]; !ok || d < old {
				t.meters[p] = d
				t.next[p] = n
				q = append(q, p)
			}
		}
	}
	return t
}

type city struct {
	homes   []*node
	targets map[string][]*tree
}

func streets(data, places []byte, scope string) (city, error) {
	var geo struct {
		Features []struct {
			Properties struct{ Kind string }
			Geometry   struct{ Coordinates json.RawMessage }
		}
	}
	var poi []struct {
		Kind     string
		Lon, Lat float64
	}
	var c city
	if json.Unmarshal(data, &geo) != nil || json.Unmarshal(places, &poi) != nil {
		return c, errors.New("invalid OSM data")
	}
	// Clip the extract to the island corridor, excluding the opposite river banks.
	inside := func(p point) bool {
		x, y := p[0], p[1]
		if scope == "midtown" && (y < 40.742 || y > 40.769) {
			return false
		}
		return y >= 40.714 && y <= 40.796 && x >= -74.013 && x >= -74.011+(y-40.755)*.55 && x <= -73.972+(y-40.737)*.57
	}
	var segments [][]point
	for _, f := range geo.Features {
		if f.Properties.Kind != "street" && f.Properties.Kind != "main" {
			continue
		}
		var line []point
		if err := json.Unmarshal(f.Geometry.Coordinates, &line); err != nil {
			return c, err
		}
		for i := 1; i < len(line); i++ {
			a, b := line[i-1], line[i]
			if !inside(a) || !inside(b) || a == b {
				continue
			}
			// Simplified OSM ways omit shared vertices at crossings.
			s := []point{a, b}
			r := b.sub(a)
			for j, l := range segments {
				v := l[1].sub(l[0])
				den := r.cross(v)
				if den == 0 {
					continue
				}
				offset := l[0].sub(a)
				t, u := offset.cross(v)/den, offset.cross(r)/den
				if t >= 0 && t <= 1 && u >= 0 && u <= 1 {
					p := a.mix(b, t)
					s = append(s, p)
					segments[j] = append(l, p)
				}
			}
			segments = append(segments, s)
		}
	}
	nodes := map[point]*node{}
	var all []*node
	for _, s := range segments {
		a := s[0]
		slices.SortFunc(s, func(x, y point) int { return cmp.Compare(a.distance(x), a.distance(y)) })
		var prev *node
		for _, p := range s {
			p = point{math.Round(p[0]*1e5) / 1e5, math.Round(p[1]*1e5) / 1e5}
			n := nodes[p]
			if n == nil {
				n = &node{point: p}
				nodes[p] = n
				all = append(all, n)
			}
			if prev != nil && prev != n {
				prev.edges = append(prev.edges, n)
				n.edges = append(n.edges, prev)
			}
			prev = n
		}
	}
	if len(all) == 0 {
		return c, errors.New("empty street graph")
	}
	nearest := func(p point) *node {
		best := all[0]
		d := best.distance(p)
		for _, n := range all {
			if v := n.distance(p); v < d {
				d = v
				best = n
			}
		}
		return best
	}
	hub := nearest(point{-73.977, 40.7527})
	main := routes(hub)
	all = slices.DeleteFunc(all, func(n *node) bool { _, ok := main.meters[n]; return !ok })
	c.targets = map[string][]*tree{
		"hub":    {main, routes(nearest(point{-73.993, 40.7506}))},
		"campus": {routes(nearest(point{-73.9965, 40.7295})), routes(nearest(point{-73.9645, 40.7688}))},
		"event":  {routes(nearest(point{-73.985, 40.7536}))},
	}
	for i, p := range poi {
		at := point{p.Lon, p.Lat}
		if !inside(at) {
			continue
		}
		n := nearest(at)
		if n.distance(at) > 65 {
			continue
		}
		if p.Kind == "Budynek mieszkalny" {
			c.homes = append(c.homes, n)
			continue
		}
		if i%7 == 0 && len(c.targets[p.Kind]) < 32 {
			c.targets[p.Kind] = append(c.targets[p.Kind], routes(n))
		}
	}
	for _, k := range []string{"Biuro", "Park", "Gastronomia", "Handel i usługi"} {
		if len(c.homes) == 0 || len(c.targets[k]) == 0 {
			return c, errors.New("incomplete OSM coverage: " + k)
		}
	}
	return c, nil
}
