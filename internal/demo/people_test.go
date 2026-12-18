package demo

import (
	"fmt"
	"testing"
)

func TestRoster(t *testing.T) {
	roster := Devices()
	names, nations, ages := map[string]bool{}, map[string]bool{}, map[int]bool{}
	for i := 1; i <= Population; i++ {
		id := fmt.Sprintf("p%03d", i)
		p := roster[id].Owner
		name := p.FirstName + " " + p.LastName
		if roster[id].ID != id || names[name] || p.Age < 18 || p.Nationality == "" {
			t.Fatalf("invalid fixture entry %s", id)
		}
		names[name], nations[p.Nationality], ages[p.Age] = true, true, true
	}
	if len(roster) != Population || len(ages) < 60 || len(nations) < 25 {
		t.Fatal("incomplete population")
	}
}
