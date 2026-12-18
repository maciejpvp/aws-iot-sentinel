package release

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

const DayMS int64 = 86400000

type GPSPoint struct {
	MeasuredMS  int64   `json:"measured_ms"`
	AvailableMS int64   `json:"available_ms"`
	Lat         float64 `json:"lat_deg"`
	Lon         float64 `json:"lon_deg"`
	Accuracy    float64 `json:"accuracy_m"`
}
type GPSDay struct {
	Start int64  `json:"start_ms"`
	Path  string `json:"path"`
}

type identity struct {
	Run     string `json:"run_id"`
	Release string `json:"release_id"`
	Cutoff  int64  `json:"as_of_ms"`
}
type index struct {
	identity
	Version     int               `json:"schema_version"`
	Hashes      map[string]string `json:"sha256"`
	Basemap     string            `json:"basemap"`
	Population  string            `json:"population"`
	Predictions string            `json:"predictions"`
	Days        []struct {
		City   string `json:"city"`
		Phones []struct {
			Phone   string   `json:"phone_id"`
			Profile string   `json:"profile"`
			Events  string   `json:"events"`
			History []GPSDay `json:"gps_days"`
			GPS     []struct {
				Path string `json:"path"`
			} `json:"gps_hours"`
		} `json:"phones"`
	} `json:"days"`
}

// Load resolves only manifest references. Files elsewhere (including truth)
// never enter the browser bundle.
func Load(ctx context.Context, src jobs.Source) (map[string]json.RawMessage, error) {
	raw, err := read(ctx, src, "manifest.json")
	if err != nil {
		return nil, err
	}
	var m index
	if json.Unmarshal(raw, &m) != nil || (m.Version != 1 && m.Version != 2 && m.Version != 3) || m.Run == "" || m.Release == "" || m.Cutoff <= 0 || len(m.Days) == 0 {
		return nil, jobs.ErrInvalid
	}
	files := map[string]json.RawMessage{"manifest.json": raw}
	load := func(key, dir, id string) error {
		if !v1.ValidObjectKey(key) || !strings.HasPrefix(key, dir) || m.Hashes[key] == "" {
			return jobs.ErrInvalid
		}
		data, err := read(ctx, src, key)
		if err != nil {
			return err
		}
		var doc struct {
			identity
			Phone string `json:"phone_id"`
		}
		if digest(data) != m.Hashes[key] || json.Unmarshal(data, &doc) != nil || doc.identity != m.identity || doc.Phone != id {
			return fmt.Errorf("inconsistent release slice in %s", dir)
		}
		files[key] = data
		return nil
	}
	if m.Basemap != "district.geojson" {
		return nil, jobs.ErrInvalid
	}
	if err = load(m.Basemap, m.Basemap, ""); err != nil {
		return nil, err
	}
	if err = load(m.Population, "population/", ""); err != nil {
		return nil, err
	}
	if m.Version == 2 {
		if len(m.Hashes) != 2 || m.Population != "population/hourly.json" || m.Predictions != "" {
			return nil, jobs.ErrInvalid
		}
		return files, nil
	}
	if err = load(m.Predictions, "predictions/", ""); err != nil {
		return nil, err
	}
	var deferred int
	for _, d := range m.Days {
		if err = load(d.City, "city/", ""); err != nil {
			return nil, err
		}
		if len(d.Phones) == 0 {
			return nil, jobs.ErrInvalid
		}
		seen := map[string]bool{}
		for _, p := range d.Phones {
			if p.Phone == "" || seen[p.Phone] || (m.Version == 3 && len(p.History) == 0) || (m.Version == 1 && len(p.GPS) == 0) {
				return nil, jobs.ErrInvalid
			}
			seen[p.Phone] = true
			if err = load(p.Profile, "profiles/", p.Phone); err != nil {
				return nil, err
			}
			if err = load(p.Events, "events/", p.Phone); err != nil {
				return nil, err
			}
			var profile struct {
				Evidence string `json:"evidence_path"`
			}
			if err = json.Unmarshal(files[p.Profile], &profile); err != nil {
				return nil, err
			}
			if err = load(profile.Evidence, "evidence/", p.Phone); err != nil {
				return nil, err
			}
			var last int64
			for _, day := range p.History {
				if m.Version != 3 || day.Start <= last || day.Start%DayMS != 0 || !strings.HasPrefix(day.Path, "gps/"+p.Phone+"/") {
					return nil, jobs.ErrInvalid
				}
				if err = load(day.Path, "gps/", p.Phone); err != nil {
					return nil, err
				}
				delete(files, day.Path)
				deferred++
				last = day.Start
			}
			for _, hour := range p.GPS {
				if err = load(hour.Path, "gps/", p.Phone); err != nil {
					return nil, err
				}
			}
		}
	}
	if len(files)+deferred != len(m.Hashes)+1 {
		return nil, jobs.ErrInvalid
	}
	return files, nil
}

// GPSRange rechecks each selected immutable partition after initial release verification.
func GPSRange(ctx context.Context, src jobs.Source, days []GPSDay, hashes map[string]string, id string, from, until int64) ([]GPSPoint, error) {
	out := []GPSPoint{}
	for _, d := range days {
		if d.Start >= until || d.Start+DayMS <= from {
			continue
		}
		if !v1.ValidObjectKey(d.Path) || !strings.HasPrefix(d.Path, "gps/"+id+"/") {
			return nil, jobs.ErrInvalid
		}
		raw, err := read(ctx, src, d.Path)
		if err != nil {
			return nil, err
		}
		var doc struct {
			ID     string     `json:"phone_id"`
			Start  int64      `json:"start_ms"`
			Points []GPSPoint `json:"points"`
		}
		if digest(raw) != hashes[d.Path] || json.Unmarshal(raw, &doc) != nil || doc.ID != id || doc.Start != d.Start {
			return nil, jobs.ErrInvalid
		}
		for _, p := range doc.Points {
			if p.MeasuredMS < d.Start || p.MeasuredMS >= d.Start+DayMS {
				return nil, jobs.ErrInvalid
			}
			if p.MeasuredMS >= from && p.MeasuredMS < until {
				out = append(out, p)
			}
		}
	}
	return out, nil
}
