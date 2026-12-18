package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"testing"
)

func TestReleaseAPI(t *testing.T) {
	const path = "/api/v1/releases/active"
	var failure error
	handler := routes(func(context.Context) (map[string]json.RawMessage, error) {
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
