package v1

import (
	"encoding/json/v2"
	"testing"
)

func TestRegistry(t *testing.T) {
	p := Person{ID: "s1", FirstName: "Mira", LastName: "Vale", Age: 32, Nationality: "PL", Occupation: "office"}
	for _, tc := range []struct {
		id    string
		age   int
		valid bool
	}{{"b", 32, true}, {"a", 32, false}, {"b", 33, false}, {"../b", 32, false}} {
		q := p
		q.Age = tc.age
		raw, err := json.Marshal([]Device{{ID: "a", Owner: p}, {ID: tc.id, Owner: q}})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = DecodeDevices(raw); (err == nil) != tc.valid {
			t.Fatal(tc, err)
		}
	}
}
