package population

import (
	"fmt"
	"slices"
)

type Cluster struct {
	Area                  string
	Cells                 []string
	Counts                map[string]int
	Total                 int
	X, Y, DX, DY, Density float64
	Members               []string
}
type Distribution struct {
	Flows           []Flow
	Movement        map[string]string
	Areas           map[string]int
	Counts          map[string]int
	Clusters, Cells []Cluster
}

func (c *Cluster) add(g *PopulationGroup) {
	if c.Counts == nil {
		c.Counts = map[string]int{}
	}
	c.Total += g.Count
	c.Counts[g.Movement] += g.Count
	c.X += (float64(g.X) + .5) * Side * float64(g.Count)
	c.Y += (float64(g.Y) + .5) * Side * float64(g.Count)
	c.DX += g.DX
	c.DY += g.DY
	c.Members = append(c.Members, g.Members...)
}
func (c *Cluster) finish() {
	n := float64(c.Total)
	c.X /= n
	c.Y /= n
	c.DX /= n
	c.DY /= n
	c.Density = n * 1e6 / (float64(len(c.Cells)) * Side * Side)
	slices.Sort(c.Cells)
	slices.Sort(c.Members)
}

// Clusters are connected components of occupied cells, recomputed after filtering.
func distribution(groups []*PopulationGroup, spatial bool, regions map[Location]string) Distribution {
	d := Distribution{Movement: make(map[string]string, len(groups)), Areas: map[string]int{}, Counts: map[string]int{}, Clusters: []Cluster{}, Cells: []Cluster{}}
	cells := map[Location][]*PopulationGroup{}
	for _, g := range groups {
		for _, id := range g.Members {
			d.Movement[id] = g.Movement
		}
		d.Areas[regions[g.Location]] += g.Count
		d.Counts[g.Movement] += g.Count
		if spatial {
			cells[g.Location] = append(cells[g.Location], g)
		}
	}
	if !spatial {
		return d
	}
	for _, g := range groups {
		if cells[g.Location] == nil {
			continue
		}
		queue := []Location{g.Location}
		var cluster Cluster
		for len(queue) > 0 {
			l := queue[0]
			queue = queue[1:]
			rows := cells[l]
			if rows == nil {
				continue
			}
			delete(cells, l)
			id := fmt.Sprintf("%d:%d", l.X, l.Y)
			cell := Cluster{Area: regions[l], Cells: []string{id}}
			cluster.Cells = append(cluster.Cells, id)
			for _, r := range rows {
				cell.add(r)
				cluster.add(r)
			}
			cell.finish()
			d.Cells = append(d.Cells, cell)
			for x := -1; x <= 1; x++ {
				for y := -1; y <= 1; y++ {
					next := Location{l.X + x, l.Y + y}
					if cells[next] != nil {
						queue = append(queue, next)
					}
				}
			}
		}
		cluster.finish()
		cluster.Area = Cell(cluster.X, cluster.Y).Region()
		d.Clusters = append(d.Clusters, cluster)
	}
	slices.SortStableFunc(d.Clusters, func(a, b Cluster) int { return b.Total - a.Total })
	return d
}
