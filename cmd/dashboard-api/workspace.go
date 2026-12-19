package main

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/internal/demo"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

type phoneRef struct {
	ID      string           `json:"phone_id"`
	Profile string           `json:"profile"`
	Events  string           `json:"events"`
	GPS     []release.GPSDay `json:"gps_days"`
}

func workspace(files map[string]json.RawMessage, synthetic bool, src jobs.Source) (http.Handler, error) {
	var m struct {
		Hashes     map[string]string `json:"sha256"`
		Version    int               `json:"schema_version"`
		Input      string            `json:"input_sha256"`
		Population string            `json:"population"`
		Timezone   string            `json:"timezone"`
		Days       []struct {
			Phones []phoneRef `json:"phones"`
		} `json:"days"`
	}
	var doc struct {
		Devices map[string]demo.Device `json:"devices"`
		View    population.View        `json:"view_v1"`
	}
	if json.Unmarshal(files["manifest.json"], &m) != nil || len(m.Days) == 0 || json.Unmarshal(files[m.Population], &doc) != nil || doc.View.Start <= 0 || doc.View.Start%population.Hour != 0 || doc.View.End%population.Hour != 0 || doc.View.End <= doc.View.Start || doc.View.End-doc.View.Start > 24*366*population.Hour {
		return nil, errors.New("missing population view, run make test-local")
	}
	zone, err := time.LoadLocation(m.Timezone)
	if err != nil {
		return nil, err
	}
	geo, err := newGeocoder(files["district.geojson"])
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	devices := map[string]demo.Device{}
	places := map[string]population.POI{}
	ages := map[string]int{}
	owners := map[string]string{}
	refs := map[string]phoneRef{}
	if synthetic {
		if m.Version != 3 || !demo.Trusted(m.Input, os.Getenv("SENTINEL_SYNTHETIC_SHA256")) {
			return nil, errors.New("unrecognized synthetic input")
		}
		roster := doc.Devices
		if m.Input == demo.InputSHA256 {
			roster = demo.Devices()
		}
		for _, p := range m.Days[len(m.Days)-1].Phones {
			dev, ok := roster[p.ID]
			if !ok || dev.ID != p.ID {
				return nil, errors.New("unknown fixture device")
			}
			ages[p.ID] = dev.Owner.Age
			owners[p.ID] = dev.Owner.ID
			devices[p.ID] = dev
			refs[p.ID] = p
		}
		raw, err := os.ReadFile("testdata/nyc/poi.json")
		var pois []population.POI
		if err != nil || json.Unmarshal(raw, &pois) != nil || len(doc.View.Tracks) == 0 {
			return nil, errors.New("missing OSM or track history, run make test-local")
		}
		doc.View.Index = population.ContextIndex{}
		places = doc.View.Enrich(pois)
		for _, p := range pois {
			geo.landmarks = append(geo.landmarks, landmark{project(p.Lon, p.Lat), p})
		}
		mux.HandleFunc("GET /api/v1/tracks/{hour}", func(w http.ResponseWriter, r *http.Request) {
			h, err := strconv.ParseInt(r.PathValue("hour"), 10, 64)
			if err != nil || h < doc.View.Start || h >= doc.View.End || h%population.Hour != 0 {
				http.Error(w, "invalid hour", 400)
				return
			}
			tracks := population.Tracks{}
			for id, ps := range doc.View.Tracks[h] {
				tracks[id] = ps
				if next := doc.View.Tracks[h+population.Hour][id]; len(next) > 0 {
					tracks[id] = append(slices.Clip(ps), next[0])
				}
			}
			respond(w, tracks)
		})
		mux.HandleFunc("GET /api/v1/devices/{id}", func(w http.ResponseWriter, r *http.Request) {
			ref, ok := refs[r.PathValue("id")]
			if !ok {
				http.NotFound(w, r)
				return
			}
			q, err := url.ParseQuery(r.URL.RawQuery)
			from, until, ok := interval(q, doc.View)
			if err != nil || !ok || len(q) != 0 && (!q.Has("from") || len(q) != 2) {
				http.Error(w, "invalid interval", 400)
				return
			}
			points, err := release.GPSRange(r.Context(), src, ref.GPS, m.Hashes, ref.ID, from, until)
			if err != nil {
				http.Error(w, "unavailable GPS partition", 503)
				return
			}
			result, err := deviceHistory(files, ref, from, until, zone, geo)
			if err != nil {
				http.Error(w, "invalid device history", 500)
				return
			}
			result["points"] = points
			respond(w, result)
		})
	} else {
		// Avoid retaining embedded synthetic data through the workspace closure.
		files = map[string]json.RawMessage{"district.geojson": files["district.geojson"]}
		doc.Devices = nil
		doc.View.Tracks = nil
		// Suppress before any user filters. Never return complementary totals or raw manifest references.
		doc.View.Groups = slices.DeleteFunc(doc.View.Groups, func(g population.PopulationGroup) bool { return g.Count < population.Minimum })
		for i := range doc.View.Groups {
			g := &doc.View.Groups[i]
			g.Members = nil
			g.DX = 0
			g.DY = 0
		}
	}
	mux.HandleFunc("GET /api/v1/workspace", func(w http.ResponseWriter, r *http.Request) {
		result := map[string]any{"devices": devices, "regions": population.Regions, "start": doc.View.Start, "end": doc.View.End, "timezone": m.Timezone, "minimum": population.Minimum, "side": population.Side}
		result["geography"] = files["district.geojson"]
		if synthetic {
			if m.Input == demo.InputSHA256 {
				result["companions"] = demo.Companions
			}
			result["places"] = places
			result["cohorts"] = population.Cohorts
			result["manifest"] = files["manifest.json"]

		}
		respond(w, result)
	})
	mux.HandleFunc("GET /api/v1/population", func(w http.ResponseWriter, r *http.Request) {
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			http.Error(w, "invalid query", 400)
			return
		}
		for key, values := range q {
			if !slices.Contains([]string{"from", "until", "movement", "region", "cohort", "origin", "place", "device", "cell"}, key) || key != "cell" && len(values) != 1 || slices.Contains(values, "") {
				http.Error(w, "invalid filter", 400)
				return
			}
		}
		f := population.Filter{Region: q.Get("region"), Movement: q.Get("movement")}
		f.Ages = ages
		f.Owners = owners
		f.Origin = q.Get("origin")
		if f.Origin != "" && (!synthetic || !slices.ContainsFunc(population.Regions, func(r population.Region) bool { return r.Name == f.Origin })) {
			http.Error(w, "invalid origin", 400)
			return
		}
		f.Place = q.Get("place")
		f.Device = q.Get("device")
		if id := q.Get("cohort"); id != "" {
			cohort, ok := population.Cohorts[id]
			if !ok || !synthetic || cohort.MinAge > 0 && f.Device != "" {
				http.Error(w, "invalid cohort", 400)
				return
			}
			f.Cohort = cohort
		}
		if f.Place != "" && places[f.Place].ID == "" || f.Device != "" && devices[f.Device].ID == "" {
			http.Error(w, "invalid object", 400)
			return
		}
		if f.Region != "" && !slices.ContainsFunc(population.Regions, func(area population.Region) bool { return area.Name == f.Region }) {
			http.Error(w, "invalid region", 400)
			return
		}
		if !slices.Contains([]string{"", "partial", "local", "stationary", "long"}, f.Movement) || len(q["cell"]) > 256 {
			http.Error(w, "invalid filter", 400)
			return
		}
		var ok bool
		f.From, f.Until, ok = interval(q, doc.View)
		if !ok {
			http.Error(w, "invalid interval", 400)
			return
		}
		for _, cell := range q["cell"] {
			a, b, _ := strings.Cut(cell, ":")
			x, e := strconv.Atoi(a)
			y, e2 := strconv.Atoi(b)
			if e != nil || e2 != nil {
				http.Error(w, "invalid cell", 400)
				return
			}
			f.Cells = append(f.Cells, population.Location{X: x, Y: y})
		}
		result := doc.View.Analyze(f, zone)
		if !synthetic {
			for _, d := range result.Distribution {
				for _, rows := range [][]population.Cluster{d.Cells, d.Clusters} {
					for i, c := range rows {
						if len(c.Cells) == 1 {
							rows[i].Area = geo.reverse(point{c.X, c.Y}, population.Side).Name
						}
					}
				}
			}
		}
		respond(w, result)
	})
	return mux, nil
}
func respond(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Print("workspace response interrupted")
	}
}

func interval(q url.Values, v population.View) (int64, int64, bool) {
	if len(q["from"]) > 1 || len(q["until"]) > 1 {
		return 0, 0, false
	}
	if !q.Has("from") && !q.Has("until") {
		return v.Start, v.End, true
	}
	from, e := strconv.ParseInt(q.Get("from"), 10, 64)
	until, e2 := strconv.ParseInt(q.Get("until"), 10, 64)
	return from, until, e == nil && e2 == nil && from < until && from >= v.Start && until <= v.End && from%population.Hour == 0 && until%population.Hour == 0
}
