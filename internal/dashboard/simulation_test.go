package dashboard

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"strings"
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
	poi, err := os.ReadFile("testdata/nyc/poi.json")
	if err != nil {
		t.Fatal(err)
	}
	doc, err := Decode(files)
	if err != nil {
		t.Fatal(err)
	}
	dir, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer dir.Close()
	cache := adapters.Files{Root: dir}
	if err = doc.save(t.Context(), cache); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"devices.v1.gob", "aggregate.v1.gob"} {
		stat, err := dir.Stat(key)
		if err != nil {
			t.Fatal(err)
		}
		t.Log(key, stat.Size())
	}
	doc, err = Read(t.Context(), cache, true)
	if err != nil {
		t.Fatal(err)
	}
	api, err := doc.Handler(true, src, os.Getenv("SENTINEL_SYNTHETIC_SHA256"), poi)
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
		var buf bytes.Buffer
		w := gzip.NewWriter(&buf)
		w.Write(res.Body.Bytes())
		w.Close()
		t.Log(path, res.Body.Len(), buf.Len())
		if buf.Len() > 4<<20 {
			t.Fatal("exceeds Lambda budget")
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
	for _, morning := range []bool{false, true} {
		body := fmt.Sprintf(`[{"segment":"age/18–44","morning":%t,"root":{"field":"category","op":"=","value":"Wszystkie"}},{"segment":"age/45+","morning":%t,"root":{"field":"category","op":"=","value":"Wszystkie"}}]`, morning, morning)
		path := fmt.Sprintf("/api/v1/groups/activity?from=%d&until=%d", w.Start, w.End)
		res := httptest.NewRecorder()
		api.ServeHTTP(res, httptest.NewRequest("POST", path, strings.NewReader(body)))
		var results []population.ActivityResult
		if res.Code != 200 || json.NewDecoder(res.Body).Decode(&results) != nil || len(results) != 2 || results[0].Size+results[1].Size != len(owners) {
			t.Fatal("expected unique registered owners")
		}
		for _, r := range results {
			if len(r.Cells) == 0 || strings.Contains(r.SQL, "phone_id") {
				t.Fatal("missing or unsafe activity")
			}
			for _, cell := range r.Cells {
				if cell.Start < w.Start || cell.End > w.End || morning && cell.MorningCount < population.Minimum || !morning && cell.Visits < population.Minimum {
					t.Fatal("invalid weekly bucket")
				}
			}
		}
	}
	body := `[{"segment":"age/18–44","overview":true,"root":{"field":"category","op":"=","value":"Wszystkie"}},{"segment":"age/45+","overview":true,"root":{"field":"category","op":"=","value":"Wszystkie"}}]`
	res := httptest.NewRecorder()
	api.ServeHTTP(res, httptest.NewRequest("POST", fmt.Sprintf("/api/v1/groups/activity?from=%d&until=%d", w.Start, w.End), strings.NewReader(body)))
	var reports []population.ActivityResult
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &reports) != nil || len(reports) != 2 || strings.Contains(res.Body.String(), "phone_id") {
		t.Fatal("missing or unsafe group overview")
	}
	for _, report := range reports {
		a := report.Overview
		if a == nil || a.Routines == nil || a.Routines.Size != report.Size || a.Routines.Exit == nil || a.Routines.Areas["Central Park"].People < population.Minimum || len(a.Regions) == 0 || len(a.Series) != 90*24-1 {
			t.Fatal("incomplete group summary")
		}
		for _, d := range a.Distribution {
			if len(d.Movement)+len(d.Cells)+len(d.Clusters) > 0 {
				t.Fatal("individual data leaked in group overview")
			}
		}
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
