package dashboard

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReleaseAPI(t *testing.T) {
	const path = "/api/v1/releases/active"
	var failure error
	handler := Routes(func(context.Context) (map[string]json.RawMessage, error) {
		return map[string]json.RawMessage{"manifest.json": json.RawMessage(`{"schema_version":1}`)}, failure
	})
	for _, test := range []struct {
		method, path string
		status       int
		body         string
	}{
		{"POST", path, 405, ""},
		{"GET", "/api/v1/raw", 404, ""},
		{"GET", "/api/v1/releases/truth", 404, ""},
		{"GET", path, 503, `{"error":"release_unavailable"}`},
		{"GET", path, 200, "{\"manifest.json\":{\"schema_version\":1}}\n"},
	} {
		failure = nil
		if test.status == 503 {
			failure = errors.New("private path")
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(test.method, test.path, nil))
		if w.Code != test.status {
			t.Fatalf("%s %s: %d", test.method, test.path, w.Code)
		}
		if test.body != "" && (w.Body.String() != test.body || w.Header().Get("Cache-Control") != "no-store") {
			t.Fatal("unexpected response")
		}
	}
}

func TestWorkspacePrivacy(t *testing.T) {
	files := map[string]json.RawMessage{
		"district.geojson": json.RawMessage(`{"features":[{"properties":{"kind":"street","name":"Example Avenue"},"geometry":{"coordinates":[[-73.99,40.751],[-73.98,40.751]]}}]}`),
		"manifest.json":    json.RawMessage(`{"schema_version":2,"population":"pop","timezone":"UTC","days":[{}]}`),
		"pop":              json.RawMessage(`{"view_v1":{"Start":3600000,"End":7200000,"Groups":[{"HourMS":3600000,"Count":9,"Movement":"long"},{"HourMS":3600000,"Count":10,"Movement":"stationary","Members":["private"]}]}}`),
	}
	if _, err := Workspace(files, true, nil, "", nil); err == nil {
		t.Fatal("accepted synthetic override")
	}
	api, err := Workspace(files, false, nil, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	hidden := httptest.NewRecorder()
	api.ServeHTTP(hidden, httptest.NewRequest("POST", "/api/v1/groups/activity", nil))
	if hidden.Code != 404 {
		t.Fatal("demographics enabled outside synthetic mode")
	}
	for _, path := range []string{"/api/v1/discovery?week=2026-03-02", "/api/v1/population?week=2026-03-02&discovery_id=g1"} {
		res := httptest.NewRecorder()
		api.ServeHTTP(res, httptest.NewRequest("GET", path, nil))
		if res.Code != 404 {
			t.Fatal("discovery accessible outside simulation")
		}
	}
	const good = `{"field":"movement","op":"<>","value":"long"}`
	const path = "/api/v1/groups?from=3600000&until=7200000"
	for _, bad := range []string{
		`{"field":"device","op":"=","value":"private"}`,
		`{"field":"age","op":"=","value":30}`,
		`{"field":"movement","op":"=","value":"long' OR true --"}`,
		`{"field":"region","op":"= true --","value":"Chelsea"}`,
		`{"field":"iso_day","op":"=","value":"1"}`,
		`{"field":"local_hour","op":"=","value":24}`,
		`{"field":"local_hour","op":"=","value":null}`,
		`{"field":"local_hour","op":"=","value":1.5}`,
		`{"op":"OR","children":[]}`,
		`{"op":"AND","children":[` + strings.Repeat(good+",", 63) + good + `]}`,
		`{"op":"AND","children":[` + good + `],"unit":"people"}`,
	} {
		w := httptest.NewRecorder()
		api.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader("["+good+","+bad+"]")))
		if w.Code != 400 || strings.Contains(w.Body.String(), "SELECT") {
			t.Fatal(bad, w.Code)
		}
	}
	for _, body := range []string{"[" + good + "]", "[" + good + "," + good + "]", "[" + good + "]"} {
		w := httptest.NewRecorder()
		api.ServeHTTP(w, httptest.NewRequest("POST", path, strings.NewReader(body)))
		if w.Code != 200 || strings.Contains(w.Body.String(), "private") || !strings.Contains(w.Body.String(), `"Total":10,"Classified":10,"Moving":0`) || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	for path, status := range map[string]int{
		"population?device=p017": 400, "population?movement=local&movement=long": 400,
		"population?from=3600001&until=7200000": 400, "population?from=3600000&until=7200000&cohort=young": 400,
		"population?device=%ZZ": 400, "population?cell=0:0&movement=long": 200,
		"tracks/3600000": 404, "population?cohort=young": 400, "population?place=node/1": 400, "devices/p017": 404, "releases/active": 404, "population?cell=bad": 400, "population?movement=long": 200, "population": 200, "workspace": 200} {
		w := httptest.NewRecorder()
		api.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/"+path, nil))
		if w.Code != status || strings.Contains(w.Body.String(), "private") {
			t.Fatal(path, w.Code)
		}
		if strings.HasPrefix(path, "population") && status == 200 {
			var a struct {
				Series       []struct{ Total int }
				Distribution []struct{ Cells, Clusters []struct{ Area string } }
			}
			if json.Unmarshal(w.Body.Bytes(), &a) != nil || len(a.Series) != 1 || a.Series[0].Total != map[string]int{"population": 10}[path] {
				t.Fatal(path)
			}
			d := a.Distribution[0]
			if path == "population" {
				if len(d.Cells) != 1 || len(d.Clusters) != 1 || d.Cells[0].Area != "Example Avenue" || d.Clusters[0].Area != d.Cells[0].Area {
					t.Fatal("missing aggregate geography")
				}
			} else if len(d.Cells)+len(d.Clusters) != 0 {
				t.Fatal("suppressed cell exposed")
			}
		}
	}
}

func TestAggregateAccess(t *testing.T) {
	for _, pass := range []string{"", "wrong", "test-only"} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/v1/population", nil)
		if pass != "" {
			req.SetBasicAuth("sentinel", pass)
		}
		Protected(http.NotFoundHandler(), "test-only").ServeHTTP(w, req)
		if w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("cacheable response")
		}
		if pass == "test-only" && w.Code != 404 || pass != "test-only" && w.Code != 401 {
			t.Fatal(w.Code)
		}
	}
}
