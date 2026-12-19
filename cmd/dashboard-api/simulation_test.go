package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"testing"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

// Opt-in acceptance check for the 90-day history, using the same API as the browser.
func TestSimulationHistory(t *testing.T) {
	path := os.Getenv("SENTINEL_HISTORY_TEST")
	if path == "" {
		t.Skip("requires a published 90-day local simulation")
	}
	t.Chdir("../..")
	root, err := os.OpenRoot(path)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	src := adapters.Files{Root: root}
	files, err := release.Load(t.Context(), src)
	if err != nil {
		t.Fatal(err)
	}
	api, err := workspace(files, true, src)
	if err != nil {
		t.Fatal(err)
	}
	get := func(path string, dst any) {
		t.Helper()
		res := httptest.NewRecorder()
		api.ServeHTTP(res, httptest.NewRequest("GET", "/api/v1/"+path, nil))
		if res.Code != 200 {
			t.Fatal(path, res.Code)
		}
		if err := json.NewDecoder(res.Body).Decode(dst); err != nil {
			t.Fatal(path, err)
		}
	}
	var w struct {
		Start, End int64
		Devices    map[string]v1.Device
		Places     map[string]population.POI
	}
	get("workspace", &w)
	owners, roles := map[string]bool{}, map[string]bool{}
	for _, d := range w.Devices {
		owners[d.Owner.ID] = true
		roles[d.Owner.Occupation] = true
	}
	if len(owners) != 100 || len(w.Devices) <= len(owners) || len(roles) != 7 || len(w.Places) < 10 {
		t.Fatal("incomplete population")
	}
	var a population.Analysis
	get(fmt.Sprintf("population?from=%d&until=%d", w.End-168*population.Hour, w.End), &a)
	if len(a.Series) != 90*24-1 || a.Cases != 168 || a.MAE == nil || a.Correlation == nil || len(a.Routes) == 0 || len(a.Visits) == 0 {
		t.Fatal("incomplete series or empty routes, places or forecasts")
	}
	spikes := 0
	for i, s := range a.Series {
		if s.HourMS != w.Start+int64(i)*population.Hour || s.Moving > s.Total || s.Total != len(a.Distribution[i].Movement) || s.Total > len(w.Devices) {
			t.Fatal("inconsistent hourly groups", i)
		}
		if s.P != nil && *s.P <= .05 {
			spikes++
		}
	}
	if spikes == 0 {
		t.Fatal("no measurable activity spikes")
	}
	var ages population.Analysis
	get("population?cohort=young", &ages)
	if ages.Hours == 0 || len(ages.Regions) == 0 {
		t.Fatal("missing demographic comparison")
	}
	var device struct {
		Profile struct{ Labels map[string]label }
		Points  []release.GPSPoint
		Events  struct {
			Trips     []trip
			Recurring []recurring
		}
		Evidence []evidence
	}
	get("devices/p001", &device)
	if device.Profile.Labels["M1"].Name == "" {
		t.Fatal("missing geographic label")
	}
	if len(device.Points) == 0 || len(device.Events.Trips) == 0 || len(device.Events.Recurring) == 0 || len(device.Evidence) == 0 {
		t.Fatal("empty device history")
	}
	t.Logf("hours=%d devices=%d places=%d weekly flows=%d spikes=%d weekly MAE=%.2f", len(a.Series), len(w.Devices), len(w.Places), len(a.Routes), spikes, *a.MAE)
}
