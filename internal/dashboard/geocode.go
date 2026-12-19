package dashboard

import (
	"encoding/json"
	"math"
	"strings"
	"sync"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
	"github.com/maciejpvp/aws-iot-sentinel/internal/telemetry"
)

type label struct {
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Confirmed bool   `json:"confirmed"`
}

type point struct{ x, y float64 }
type street struct {
	a, b point
	name string
}
type landmark struct {
	point
	poi population.POI
}

type geocoder struct {
	streets   []street
	landmarks []landmark
	mu        sync.Mutex
	cache     map[[3]float64]label
}

func project(lon, lat float64) point {
	x, y := telemetry.Project(lat, lon, configs.Baseline())
	return point{x, y}
}

// Use the release's OSM extract locally. No coordinates leave the workspace.
func newGeocoder(data []byte) (*geocoder, error) {
	g := &geocoder{cache: make(map[[3]float64]label)}
	var geo struct {
		Features []struct {
			Properties struct{ Kind, Name string }
			Geometry   struct{ Coordinates json.RawMessage }
		}
	}
	if len(data) == 0 {
		return g, nil
	}
	if err := json.Unmarshal(data, &geo); err != nil {
		return nil, err
	}
	for _, f := range geo.Features {
		p := f.Properties
		if p.Name == "" || (p.Kind != "street" && p.Kind != "main") {
			continue
		}
		var line [][2]float64
		if err := json.Unmarshal(f.Geometry.Coordinates, &line); err != nil {
			return nil, err
		}
		var a point
		for i, c := range line {
			b := project(c[0], c[1])
			if i > 0 && a != b {
				g.streets = append(g.streets, street{a, b, p.Name})
			}
			a = b
		}
	}
	return g, nil
}

func (g *geocoder) reverse(p point, radius float64) label {
	key := [3]float64{p.x, p.y, radius}
	g.mu.Lock()
	defer g.mu.Unlock()
	if l, ok := g.cache[key]; ok {
		return l
	}
	l := g.lookup(p, radius)
	g.cache[key] = l
	return l
}

func (g *geocoder) lookup(p point, radius float64) label {
	// A broad stop or a 250 m aggregate cannot identify an establishment.
	kind := "Ulica"
	if radius >= 0 && radius <= 10 {
		candidate := -1
		confirmed := false
		for i, q := range g.landmarks {
			d := math.Hypot(p.x-q.x, p.y-q.y)
			if d > 15 {
				continue
			}
			if candidate != -1 || d > 5 {
				candidate = -1
				break
			}
			candidate = i
			confirmed = d <= 1 && radius <= 5
		}
		if candidate >= 0 {
			poi := g.landmarks[candidate].poi
			// Ways and relations have only bounding-box centres in the extract.
			if poi.Kind == "Budynek mieszkalny" {
				kind = poi.Kind
			} else if poi.Name != "" && strings.HasPrefix(poi.ID, "node/") {
				return label{poi.Name, poi.Kind, confirmed}
			}
		}
	}
	best := 100.
	var name string
	for _, s := range g.streets {
		dx, dy := s.b.x-s.a.x, s.b.y-s.a.y
		x, y := p.x-s.a.x, p.y-s.a.y
		t := min(1., max(0., (x*dx+y*dy)/(dx*dx+dy*dy)))
		if d := math.Hypot(x-t*dx, y-t*dy); d < best {
			best, name = d, s.name
		}
	}
	if name != "" {
		return label{name, kind, false}
	}
	area := population.Cell(p.x, p.y)
	return label{area.Region(), "Rejon", false}
}
