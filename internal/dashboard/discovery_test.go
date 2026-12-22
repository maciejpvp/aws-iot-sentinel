package dashboard

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/discovery"
)

func TestDiscoveryCatalog(t *testing.T) {
	start, _ := time.Parse(time.DateOnly, "2026-02-02")
	end := start.AddDate(0, 0, 14)
	devices := map[string]v1.Device{}
	var coverage []discovery.Coverage
	var encounters []v1.Encounter
	proof := map[string]v1.Encounter{}
	for _, id := range []string{"a", "b", "c", "d", "e", "f"} {
		devices[id] = v1.Device{ID: id, Owner: v1.Person{ID: id}}
		for h := 0; h < 72; h++ {
			coverage = append(coverage, discovery.Coverage{Phone: id, Hour: start.Add(time.Duration(h) * time.Hour).UnixMilli(), Mask: 1<<60 - 1})
		}
	}
	for _, pair := range []string{"ab", "bc", "ac", "de", "ef", "df", "cd"} {
		for i := 0; i < 3; i++ {
			ms := start.AddDate(0, 0, i).UnixMilli()
			id := pair + string(rune('0'+i))
			ep := v1.Encounter{EncounterID: id, PhoneA: pair[:1], PhoneB: pair[1:], StartMS: ms, EndMS: ms + 600000, Kind: "stationary"}
			proof[id] = ep
			encounters = append(encounters, ep)
		}
	}
	d, err := discovery.Build(t.Context(), v1.Discovery{Rules: configs.Discovery(), Cutoff: end.UnixMilli(), Release: "v01"}, start, end, devices, coverage, encounters)
	if err != nil {
		t.Fatal(err)
	}
	c, err := indexDiscovery(d, devices, proof)
	if err != nil || len(d.Weeks[0].Groups) != 2 {
		t.Fatal("bridge", err)
	}
	id := d.Weeks[0].Groups[0].ID
	for _, tc := range []struct {
		query                string
		status, count, proof int
	}{
		{"week=2026-02-02", 200, 2, 0},
		{"week=2026-02-02&person_id=a", 200, 1, 0},
		{"week=2026-02-02&group_id=" + id, 200, 1, 9},
		{"week=2026-02-09", 200, 0, 0},
		{"week=2026-02-02&group_id=missing", 404, 0, 0},
		{"week=2026-02-02&release=old", 404, 0, 0},
		{"week=2026-02-02&person_id=a&group_id=a", 400, 0, 0},
		{"week=2026-02-02&week=2026-02-09", 400, 0, 0},
		{"", 400, 0, 0},
	} {
		r := httptest.NewRecorder()
		c.serve(r, httptest.NewRequest("GET", "/api/v1/discovery?"+tc.query, nil))
		var out struct {
			Groups []v1.Community
			Proof  map[string]v1.Encounter
		}
		if r.Code != tc.status || r.Code == 200 && (json.Unmarshal(r.Body.Bytes(), &out) != nil || out.Groups == nil || len(out.Groups) != tc.count || len(out.Proof) != tc.proof) {
			t.Fatal(tc, r.Code)
		}
	}
	if (Snapshot{Discovery: d}).aggregate().Discovery != nil {
		t.Fatal("aggregate contains group membership")
	}
	d.Version++
	if _, err := indexDiscovery(d, devices, proof); err == nil {
		t.Fatal("unknown version")
	}
	d.Version--
	g := &d.Weeks[0].Groups[0]
	for _, invalid := range []string{"b", "unknown"} {
		g.Members[0] = invalid
		if _, err := indexDiscovery(d, devices, proof); err == nil {
			t.Fatal("invalid member")
		}
	}
	g.Members[0] = "a"
	delete(proof, "ab0")
	if _, err := indexDiscovery(d, devices, proof); err == nil {
		t.Fatal("missing proof")
	}
}
