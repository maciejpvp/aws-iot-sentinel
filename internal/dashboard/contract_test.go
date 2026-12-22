package dashboard

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/demo"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
)

func TestEndpointRegistration(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{"days": []any{struct{}{}}, "timezone": "UTC", "schema_version": 3, "input_sha256": demo.InputSHA256})
	doc := Snapshot{
		Files: map[string]json.RawMessage{"manifest.json": raw, "predictions/index.json": []byte(`{"metrics":[]}`)},
		View: population.View{Start: population.Hour, End: 2 * population.Hour, Tracks: map[int64]population.Tracks{population.Hour: {"p001": {{population.Hour, 1, 1}}}},
			Groups: []population.PopulationGroup{{Count: 1, Members: []string{"hidden"}}, {Count: population.Minimum, Members: []string{"p001"}, DX: 1}}}}
	safe := doc.aggregate()
	if len(safe.View.Groups) != 1 || safe.View.Groups[0].Members != nil || safe.View.Groups[0].DX != 0 || safe.View.Tracks != nil || safe.Files["predictions/index.json"] != nil {
		t.Fatal("unsafe aggregate")
	}
	api, err := doc.Handler(true, nil, "", []byte("[]"))
	if err != nil {
		t.Fatal(err)
	}
	for name, e := range v1.Endpoints() {
		h := api
		if name == "active" {
			h = Routes(func(context.Context) (map[string]json.RawMessage, error) { return doc.Files, nil })
		}
		path := strings.NewReplacer("{id}", "unknown", "{hour}", "3600000").Replace(e.Endpoint)
		req := httptest.NewRequest(e.Method, path, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if req.Pattern != e.Pattern() {
			t.Fatalf("%s has no registered handler", name)
		}
		if name == "discovery" && w.Code != 404 {
			t.Fatal("legacy release exposed discovery")
		}
		if e.Method == "GET" && name != "device" && name != "discovery" && (w.Code != 200 || !json.Valid(w.Body.Bytes())) {
			t.Fatal(name, w.Code)
		}
	}
}
