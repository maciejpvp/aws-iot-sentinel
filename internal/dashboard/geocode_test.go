package dashboard

import (
	"testing"

	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
)

func TestReverseOSM(t *testing.T) {
	g, err := newGeocoder([]byte(`{"features":[{"properties":{"kind":"street","name":"Example Street"},"geometry":{"coordinates":[[-74,40.75],[-73.98,40.75]]}}]}`))
	if err != nil {
		t.Fatal(err)
	}
	cafe := landmark{point{}, population.POI{ID: "node/1", Name: "Example Cafe", Kind: "Gastronomia"}}
	g.landmarks = []landmark{cafe}
	hit := g.reverse(point{}, 3)
	if !hit.Confirmed || hit.Name != cafe.poi.Name || hit.Kind != cafe.poi.Kind {
		t.Fatal(hit)
	}
	if l := g.lookup(point{4, 0}, 3); l.Confirmed || l.Name != cafe.poi.Name {
		t.Fatal(l)
	}
	g.landmarks[0].poi.Name = "changed"
	if g.reverse(point{}, 3) != hit {
		t.Fatal("cache miss")
	}
	street := label{"Example Street", "Ulica", false}
	if g.reverse(point{}, population.Side) != street || g.reverse(point{6, 0}, 3) != street || g.reverse(point{}, 11) != street {
		t.Fatal("uncertain location identified as establishment")
	}
	g.landmarks[0].poi.ID = "way/1"
	if g.lookup(point{}, 3) != street {
		t.Fatal("confirmed bounding box")
	}
	g.landmarks[0].poi.Kind = "Budynek mieszkalny"
	if l := g.lookup(point{}, 3); l.Confirmed || l.Name != street.Name || l.Kind != "Budynek mieszkalny" {
		t.Fatal(l)
	}
	g.landmarks = append(g.landmarks, cafe)
	if g.lookup(point{}, 3) != street {
		t.Fatal("ambiguous POIs")
	}
	if l := g.lookup(point{0, 200}, 3); l.Name == "" || l.Kind != "Rejon" || l.Confirmed {
		t.Fatal(l)
	}
}
