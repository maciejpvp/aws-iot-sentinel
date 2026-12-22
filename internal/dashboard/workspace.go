package dashboard

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/demo"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

type recordWeek struct {
	Start       string
	From, Until int64
}
type phoneRef struct {
	ID      string           `json:"phone_id"`
	Profile string           `json:"profile"`
	Events  string           `json:"events"`
	GPS     []release.GPSDay `json:"gps_days"`
}

type Snapshot struct {
	Discovery *v1.Discovery              `json:"discovery_v1,omitempty"`
	Files     map[string]json.RawMessage `json:"-"`

	Devices map[string]demo.Device `json:"devices"`
	View    population.View        `json:"view_v1"`
}

func Decode(files map[string]json.RawMessage) (Snapshot, error) {
	var m struct {
		Population string `json:"population"`
		Release    string `json:"release_id"`
		Cutoff     int64  `json:"as_of_ms"`
		Zone       string `json:"timezone"`
		Version    int    `json:"schema_version"`
	}
	var doc Snapshot
	if json.Unmarshal(files["manifest.json"], &m) != nil || json.Unmarshal(files[m.Population], &doc) != nil {
		return doc, jobs.ErrInvalid
	}
	if d := doc.Discovery; d != nil && (m.Version != 3 || d.Version != 1 || d.Release != m.Release || d.Zone != m.Zone || d.Cutoff != m.Cutoff || len(doc.Devices) == 0) {
		return doc, jobs.ErrInvalid
	}
	doc.Files = maps.Clone(files)
	delete(doc.Files, m.Population)
	return doc, nil
}

func Workspace(files map[string]json.RawMessage, synthetic bool, src jobs.Source, pin string, raw []byte) (http.Handler, error) {
	doc, err := Decode(files)
	if err != nil {
		return nil, err
	}
	return doc.Handler(synthetic, src, pin, raw)
}

func (doc Snapshot) Handler(synthetic bool, src jobs.Source, pin string, raw []byte) (http.Handler, error) {
	files := doc.Files
	var m struct {
		Hashes   map[string]string `json:"sha256"`
		Version  int               `json:"schema_version"`
		Input    string            `json:"input_sha256"`
		Timezone string            `json:"timezone"`
		Days     []struct {
			Phones []phoneRef `json:"phones"`
		} `json:"days"`
	}
	if json.Unmarshal(files["manifest.json"], &m) != nil || len(m.Days) == 0 || doc.View.Start <= 0 || doc.View.Start%population.Hour != 0 || doc.View.End%population.Hour != 0 || doc.View.End <= doc.View.Start || doc.View.End-doc.View.Start > 24*366*population.Hour {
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
	routes := v1.Endpoints()
	mux := http.NewServeMux()
	devices := map[string]demo.Device{}
	places := map[string]population.POI{}
	ages := map[string]int{}
	owners := map[string]string{}
	refs := map[string]phoneRef{}
	var activity population.Activity
	var catalogIndex catalog
	proof := map[string]v1.Encounter{}
	if synthetic {
		if m.Version != 3 || !demo.Trusted(m.Input, pin) {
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

		var pois []population.POI
		if json.Unmarshal(raw, &pois) != nil || len(doc.View.Tracks) == 0 {
			return nil, errors.New("missing OSM or track history, run make test-local")
		}
		doc.View.Index = population.ContextIndex{}
		places = doc.View.Enrich(pois)
		for _, p := range pois {
			geo.landmarks = append(geo.landmarks, landmark{project(p.Lon, p.Lat), p})
		}
		var residents []population.Resident
		seen := map[string]bool{}
		for _, id := range slices.Sorted(maps.Keys(devices)) {
			person := devices[id].Owner
			if person.ID == "" {
				person.ID = id
			}

			var events struct {
				Encounters []v1.Encounter         `json:"encounters"`
				Visits     []v1.Visit             `json:"visits"`
				Trips      []population.Departure `json:"trips"`
			}
			if json.Unmarshal(files[refs[id].Events], &events) != nil {
				return nil, errors.New("invalid synthetic visits")
			}
			if doc.Discovery != nil {
				for _, e := range events.Encounters {
					proof[e.EncounterID] = e
				}
			}
			if seen[person.ID] {
				continue
			}
			seen[person.ID] = true
			var profile struct {
				Home struct {
					ID     string `json:"place_id"`
					Status string `json:"status"`
				} `json:"home"`
			}
			if err := json.Unmarshal(files[refs[id].Profile], &profile); err != nil {
				return nil, err
			}
			home := ""
			if profile.Home.Status == "stable" {
				home = profile.Home.ID
			}
			residents = append(residents, population.Resident{Phone: id, Home: home, Person: person, Visits: events.Visits, Trips: events.Trips})
		}
		catalogIndex, err = indexDiscovery(doc.Discovery, devices, proof)
		if err != nil {
			return nil, err
		}
		if doc.Discovery != nil {
			// Local simulations may share release_id. Bind deep links to the actual catalog.
			catalogIndex.Release += "." + m.Hashes["population/hourly.json"]
		}
		mux.HandleFunc(routes["discovery"].Pattern(), catalogIndex.serve)
		activity = population.NewActivity(residents, pois, doc.View.Start, doc.View.End, zone)
		mux.HandleFunc(routes["activity"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
			var groups []population.ActivityQuery
			from, until, ok := groupRequest(w, r, doc.View, &groups)
			if !ok {
				return
			}
			results, err := activity.Evaluate(r.Context(), from, until, groups)
			if err != nil {
				http.Error(w, "invalid activity group", 400)
				return
			}
			for i, q := range groups {
				if !q.Overview {
					continue
				}
				results[i].Overview, err = activity.Overview(r.Context(), doc.View, q, results[i].Cells, from, until, zone)
				if err != nil {
					http.Error(w, "invalid overview", 400)
					return
				}
			}
			respond(w, results)
		})
		mux.HandleFunc(routes["predictions"].Pattern(), func(w http.ResponseWriter, r *http.Request) { respond(w, files["predictions/index.json"]) })
		mux.HandleFunc(routes["tracks"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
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
		mux.HandleFunc(routes["device"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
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
		doc = doc.aggregate()
		files = doc.Files
	}
	rows := doc.View.GroupRows(zone, synthetic)
	regions := map[string]bool{}
	movements := map[string]bool{}
	for _, row := range rows {
		regions[row.Region] = true
		movements[row.Movement] = true
	}
	mux.HandleFunc(routes["groups"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
		var groups []population.Condition
		from, until, ok := groupRequest(w, r, doc.View, &groups)
		if !ok {
			return
		}
		results, err := population.EvaluateGroups(r.Context(), rows, from, until, groups)
		if err != nil {
			http.Error(w, "invalid group", 400)
			return
		}
		respond(w, results)
	})
	mux.HandleFunc(routes["workspace"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
		result := map[string]any{"devices": devices, "regions": population.Regions, "start": doc.View.Start, "end": doc.View.End, "timezone": m.Timezone, "minimum": population.Minimum, "side": population.Side}
		result["group_overview"] = true
		result["dimensions"] = map[string]any{"region": regions, "movement": movements}
		result["geography"] = files["district.geojson"]
		if synthetic {
			if m.Input == demo.InputSHA256 {
				result["companions"] = demo.Companions
			}
			result["places"] = places
			if doc.Discovery != nil {
				weeks := []recordWeek{}
				for _, w := range doc.Discovery.Weeks {
					weeks = append(weeks, recordWeek{w.Start, w.From, w.Until})
				}
				result["discovery"] = map[string]any{"weeks": weeks, "version": doc.Discovery.Version, "release": catalogIndex.Release}
			}
			result["activity"] = map[string]any{"segments": activity.Segments, "fields": population.ActivityFields, "weeks": activity.Weeks}
			result["cohorts"] = population.Cohorts
			result["manifest"] = files["manifest.json"]

		}
		respond(w, result)
	})
	mux.HandleFunc(routes["population"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			http.Error(w, "invalid query", 400)
			return
		}
		for key, values := range q {
			if !slices.Contains([]string{"from", "until", "movement", "region", "cohort", "origin", "place", "device", "cell", "discovery_id", "week", "release"}, key) || key != "cell" && len(values) != 1 || slices.Contains(values, "") {
				http.Error(w, "invalid filter", 400)
				return
			}
		}
		f := population.Filter{Region: q.Get("region"), Movement: q.Get("movement")}
		if q.Has("week") || q.Has("discovery_id") || q.Has("release") {
			if !synthetic || catalogIndex.Release == "" {
				http.NotFound(w, r)
				return
			}
			if !q.Has("week") || !q.Has("discovery_id") {
				http.Error(w, "incomplete group", 400)
				return
			}
			group, ok := catalogIndex.Weeks[q.Get("week")].ByID[q.Get("discovery_id")]
			if !ok || q.Has("release") && q.Get("release") != catalogIndex.Release {
				http.NotFound(w, r)
				return
			}
			f.Members = map[string]bool{}
			for id, owner := range owners {
				if slices.Contains(group.Members, owner) {
					f.Members[id] = true
				}
			}
			f.Discovered = true
		}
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
		if f.Discovered && f.Device == "" && f.Region == "" && f.Movement == "" && f.Origin == "" && f.Place == "" && !q.Has("cohort") && len(f.Cells) == 0 {
			result.Routines, err = activity.Discovered(r.Context(), f.Members, f.From, f.Until, zone)
			if err != nil {
				http.Error(w, "analysis interrupted", 500)
				return
			}
		}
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
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery != "" && (r.URL.Path == "/api/v1/workspace" || r.URL.Path == "/api/v1/predictions" || strings.HasPrefix(r.URL.Path, "/api/v1/tracks/")) {
			http.Error(w, "invalid query", 400)
			return
		}
		mux.ServeHTTP(w, r)
	}), nil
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

func groupRequest(w http.ResponseWriter, r *http.Request, view population.View, groups any) (int64, int64, bool) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	from, until, ok := interval(q, view)
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768))
	decoder.DisallowUnknownFields()
	if err != nil || !ok || len(q) != 2 || !q.Has("from") || decoder.Decode(groups) != nil || decoder.Decode(new(any)) != io.EOF {
		http.Error(w, "invalid group request", 400)
		return 0, 0, false
	}
	return from, until, true
}
