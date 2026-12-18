package release

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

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
			Phone   string `json:"phone_id"`
			Profile string `json:"profile"`
			Events  string `json:"events"`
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
	if json.Unmarshal(raw, &m) != nil || m.Version != 1 || m.Run == "" || m.Release == "" || m.Cutoff <= 0 || len(m.Days) == 0 {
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
	if err = load(m.Predictions, "predictions/", ""); err != nil {
		return nil, err
	}
	for _, d := range m.Days {
		if err = load(d.City, "city/", ""); err != nil {
			return nil, err
		}
		if len(d.Phones) == 0 {
			return nil, jobs.ErrInvalid
		}
		seen := map[string]bool{}
		for _, p := range d.Phones {
			if p.Phone == "" || seen[p.Phone] || len(p.GPS) == 0 {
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
			for _, hour := range p.GPS {
				if err = load(hour.Path, "gps/", p.Phone); err != nil {
					return nil, err
				}
			}
		}
	}
	if len(files) != len(m.Hashes)+1 {
		return nil, jobs.ErrInvalid
	}
	return files, nil
}
