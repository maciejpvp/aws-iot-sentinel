// Package release builds immutable, credential-free slices from a single scoped attempt.
package release

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/parquet-go/parquet-go"
	"github.com/tidwall/geodesic"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/demo"
	"github.com/maciejpvp/aws-iot-sentinel/internal/discovery"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/mobility"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
)

type record map[string]any

type Publisher struct {
	SyntheticPin string
	Source       jobs.Source
	Store        interface {
		jobs.Source
		jobs.Destination
	}
	Rules configs.MobilityRules
}
type edition struct {
	Publisher
	clean        v1.CleanManifest
	day          mobility.Day
	date, prefix string
	hashes       map[string]string
}

func read(ctx context.Context, s jobs.Source, key string) ([]byte, error) {
	f, err := s.Open(ctx, key)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

func digest(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

func (e edition) save(ctx context.Context, key string, doc record) error {
	doc["run_id"] = e.clean.RunID
	doc["release_id"] = e.clean.ReleaseID
	doc["as_of_ms"] = e.day.CutoffMS
	data, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	path := e.prefix + key
	if err = e.Store.Create(ctx, path, bytes.NewReader(data)); err != nil {
		return err
	}
	actual, err := read(ctx, e.Store, path)
	if err != nil {
		return err
	}
	if !bytes.Equal(actual, data) {
		return errors.New("release read-back mismatch")
	}
	if key != "manifest.json" {
		e.hashes[key] = digest(data)
	}
	return nil
}

// Run only writes the manifest after all referenced files have passed read-back.
func (p Publisher) Run(ctx context.Context, key, date string, basemap []byte) (string, error) {
	var m v1.CleanManifest
	data, err := read(ctx, p.Source, key)
	if err != nil {
		return "", err
	}
	if json.Unmarshal(data, &m) != nil || m.ValidateRequest() != nil || m.ValidatePartitions() != nil || key != m.ManifestKey() || m.RulesVersion != p.Rules.Version || date < m.FromLocalDate || date >= m.UntilLocalDate {
		return "", jobs.ErrInvalid
	}
	loc, err := time.LoadLocation(p.Rules.Timezone)
	if err != nil {
		return "", err
	}
	day, err := mobility.LocalDay(date, loc)
	if err != nil {
		return "", err
	}
	e := edition{Publisher: p, clean: m, day: day, date: date, prefix: "published/" + m.RunID + "/" + m.ReleaseID + "/", hashes: map[string]string{}}
	var geo record
	if json.Unmarshal(basemap, &geo) != nil || geo["type"] != "FeatureCollection" {
		return "", jobs.ErrInvalid
	}
	if err = e.save(ctx, "district.geojson", geo); err != nil {
		return "", err
	}
	builder := population.Builder{View: population.View{Start: day.Start.UnixMilli(), End: day.End.UnixMilli()}, Synthetic: demo.Trusted(m.InputSHA256, p.SyntheticPin)}
	if !builder.Synthetic {
		from := day.Start.AddDate(0, 0, -28).UTC().Format(time.DateOnly)
		until := day.End.Add(-time.Millisecond).UTC().Format(time.DateOnly)
		for _, part := range m.Partitions {
			if part.EventDate < from || part.EventDate > until {
				continue
			}
			err := jobs.ScanClean(ctx, p.Source, part, func(row v1.CleanPosition) error {
				if row.PhoneID == "" || row.AvailableMS <= 0 || !(row.AccuracyM > 0) || math.IsNaN(row.XM+row.YM) || math.IsInf(row.XM+row.YM, 0) {
					return jobs.ErrInvalid
				}
				if row.AccuracyM <= p.Rules.MaxAccuracyM {
					builder.Observe(row)
				}
				return nil
			})
			if err != nil {
				return "", err
			}
		}
		const path = "population/hourly.json"
		if err := e.save(ctx, path, record{"view_v1": builder.Finish()}); err != nil {
			return "", err
		}
		manifest := record{"schema_version": 2, "timezone": loc.String(), "rules_version": m.RulesVersion, "basemap": "district.geojson", "population": path, "sha256": e.hashes, "days": []record{{"local_date": date}}}
		if err := e.save(ctx, "manifest.json", manifest); err != nil {
			return "", err
		}
		return e.prefix + "manifest.json", nil
	}
	var devices map[string]v1.Device
	if m.InputSHA256 != demo.InputSHA256 {
		raw, err := read(ctx, p.Source, m.InputManifest)
		if err != nil {
			return "", err
		}
		manifest, err := v1.DecodeManifest(raw)
		if err != nil || digest(raw) != m.InputSHA256 || manifest.Source != "fixture" || manifest.EntitiesSHA256 == "" {
			return "", jobs.ErrInvalid
		}
		devices, err = jobs.Registry(ctx, p.Source, manifest)
		if err != nil {
			return "", err
		}
	}
	tables := map[string][]record{}
	for _, name := range []string{"hourly", "activity", "metrics", "claims", "workplaces", "votes", "rhythm", "next_place", "departures", "flows"} {
		tables[name], err = e.table(ctx, name)
		if err != nil {
			return "", fmt.Errorf("read %s: %w", name, err)
		}
	}
	if len(tables["hourly"]) == 0 || (devices == nil && len(tables["metrics"]) == 0) {
		return "", jobs.ErrIncomplete
	}
	if err = e.save(ctx, "predictions/index.json", record{"activity": tables["activity"], "metrics": tables["metrics"]}); err != nil {
		return "", err
	}

	begin, err := time.ParseInLocation(time.DateOnly, m.FromLocalDate, loc)
	if err != nil {
		return "", err
	}
	builder.Start = begin.UnixMilli()
	data, err = read(ctx, e.Source, "features/encounters/part.parquet")
	if err != nil {
		return "", err
	}
	episodes, err := parquet.Read[v1.Encounter](bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", err
	}
	// Release the coverage masks before materializing the GPS history.
	var catalog *v1.Discovery
	if devices != nil {
		f, err := e.Source.Open(ctx, "sql/coverage.jsonl")
		if err != nil {
			return "", err
		}
		defer f.Close()
		var rows []discovery.Coverage
		dec := json.NewDecoder(f)
		for {
			var row discovery.Coverage
			err := dec.Decode(&row)
			if err == io.EOF {
				break
			}
			if err != nil {
				return "", err
			}
			rows = append(rows, row)
		}
		catalog, err = discovery.Build(ctx, v1.Discovery{Rules: configs.Discovery(), Release: m.ReleaseID, Cutoff: day.CutoffMS}, begin, day.End, devices, rows, episodes)
		if err != nil {
			return "", err
		}
	}
	phones, err := e.phones(ctx, tables, &builder, episodes)
	if err != nil {
		return "", err
	}
	doc := record{"hours": tables["hourly"], "flows": tables["flows"], "view_v1": builder.Finish()}
	if devices != nil {
		for _, ref := range phones {
			if devices[ref["phone_id"].(string)].ID == "" {
				return "", jobs.ErrInvalid
			}
		}
		doc["devices"] = devices
		doc["discovery_v1"] = catalog
	}
	if err = e.save(ctx, "population/hourly.json", doc); err != nil {
		return "", err
	}
	cells, err := e.cells(tables)
	if err != nil {
		return "", err
	}
	city := "city/" + date + ".json"
	if err = e.save(ctx, city, record{"start_ms": day.Start.UnixMilli(), "end_ms": day.End.UnixMilli(), "cells": cells, "cell_size_m": population.Side}); err != nil {
		return "", err
	}
	manifest := record{"schema_version": 3, "rules_version": m.RulesVersion, "timezone": p.Rules.Timezone, "input_sha256": m.InputSHA256,
		"basemap": "district.geojson", "attribution": "© OpenStreetMap contributors", "population": "population/hourly.json", "predictions": "predictions/index.json",
		"clean_rows": m.CleanRows, "raw_rows": m.RawRows, "rejected": m.Rejected, "duplicates": m.Duplicates, "from_local_date": m.FromLocalDate, "sha256": e.hashes,
		"days": []record{{"local_date": date, "as_of_ms": day.CutoffMS, "city": city, "phones": phones}}}
	if err = e.save(ctx, "manifest.json", manifest); err != nil {
		return "", err
	}
	return e.prefix + "manifest.json", nil
}

func (e edition) table(ctx context.Context, name string) ([]record, error) {
	f, err := e.Source.Open(ctx, "sql/"+name+".jsonl")
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var out []record
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		if len(scanner.Bytes()) == 0 {
			continue
		}
		var row record
		if json.Unmarshal(scanner.Bytes(), &row) != nil || row == nil {
			return nil, jobs.ErrInvalid
		}
		if hour, ok := row["hour_ms"].(float64); ok {
			minMS := e.day.Start.UnixMilli()
			if name == "hourly" {
				minMS = e.day.Start.AddDate(0, 0, -1).UnixMilli()
			}
			if int64(hour) < minMS || int64(hour) >= e.day.End.UnixMilli() {
				continue
			}
		}
		if name == "next_place" && row["model"] != "transitions-v1" {
			continue
		}
		delete(row, "actual")
		out = append(out, row)
	}
	return out, scanner.Err()
}

func (e edition) coords(x, y float64) (lat, lon float64) {
	geodesic.WGS84.Direct(e.Rules.OriginLat, e.Rules.OriginLon, math.Atan2(x, y)*180/math.Pi, math.Hypot(x, y), &lat, &lon, nil)
	return
}

func (e edition) cells(tables map[string][]record) (map[string][2]float64, error) {
	cells := map[string][2]float64{}
	for _, name := range []string{"hourly", "activity"} {
		for _, row := range tables[name] {
			id, ok := row["cell_id"].(string)
			if !ok {
				return nil, jobs.ErrInvalid
			}
			x, y, _ := strings.Cut(id, ":")
			i, errX := strconv.Atoi(x)
			j, errY := strconv.Atoi(y)
			if errX != nil || errY != nil {
				return nil, jobs.ErrInvalid
			}
			lat, lon := e.coords((float64(i)+0.5)*population.Side, (float64(j)+0.5)*population.Side)
			cells[id] = [2]float64{lon, lat}
		}
	}
	return cells, nil
}

func selectPhone(rows []record, id string) []record {
	result := []record{}
	for _, r := range rows {
		if r["phone_id"] == id || r["phone_a"] == id || r["phone_b"] == id {
			result = append(result, r)
		}
	}
	return result
}

func (e edition) phones(ctx context.Context, tables map[string][]record, builder *population.Builder, episodes []v1.Encounter) ([]record, error) {
	days := map[string][]record{}
	points := map[string][]GPSPoint{}
	var date int64
	flush := func() error {
		for id, ps := range points {
			path := "gps/" + id + "/" + time.UnixMilli(date).UTC().Format(time.DateOnly) + ".json"
			if err := e.save(ctx, path, record{"phone_id": id, "start_ms": date, "points": ps}); err != nil {
				return err
			}
			days[id] = append(days[id], record{"start_ms": date, "path": path})
		}
		clear(points)
		return nil
	}
	job := jobs.VisitJob{Input: e.Source, Rules: e.Rules, Observe: func(p v1.CleanPosition) error {
		builder.Observe(p)
		// Clean partitions arrive in UTC order, even when devices are interleaved.
		day := p.MeasuredMS / DayMS * DayMS
		if day != date {
			if err := flush(); err != nil {
				return err
			}
			date = day
		}
		points[p.PhoneID] = append(points[p.PhoneID], GPSPoint{p.MeasuredMS, p.AvailableMS, p.LatDeg, p.LonDeg, p.AccuracyM})
		return nil
	}}
	s, err := job.Run(ctx, e.clean.ManifestKey(), e.date)
	if err != nil {
		return nil, err
	}
	if err = flush(); err != nil {
		return nil, err
	}
	var ids []string
	for id := range days {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	if len(ids) == 0 {
		return nil, jobs.ErrIncomplete
	}
	exits := map[string]*int64{}
	for _, x := range s.Exits {
		exits[x.VisitID] = x.ConfirmedMS
	}
	var phones []record
	for _, id := range ids {
		profile := "profiles/" + e.date + "/" + id + ".json"
		events := "events/" + e.date + "/" + id + ".json"
		evidence := "evidence/" + id + ".json"
		places := []record{}
		for _, place := range s.Places {
			if place.PhoneID == id {
				lat, lon := e.coords(place.XM, place.YM)
				places = append(places, record{"place_id": place.PlaceID, "lat_deg": lat, "lon_deg": lon, "radius_p90_m": place.RadiusP90M, "visit_days": place.VisitDays, "dwell_s": place.DwellS})
			}
		}
		visits := []v1.Visit{}
		items := []record{}
		for _, v := range s.Visits {
			if v.PhoneID != id {
				continue
			}
			visits = append(visits, v)
			if v.EndMS == nil || exits[v.VisitID] == nil {
				continue
			}
			items = append(items, record{"source_table": "features.visits", "source_id": v.VisitID, "phone_id": id, "start_ms": v.StartMS, "end_ms": *v.EndMS,
				"review_start_ms": max(builder.Start, *v.EndMS-30000), "review_end_ms": *exits[v.VisitID] + 1})
		}
		encounters := []v1.Encounter{}
		for _, a := range episodes {
			if (a.PhoneA == id || a.PhoneB == id) && a.EndMS > builder.Start && a.StartMS < e.day.End.UnixMilli() {
				encounters = append(encounters, a)
			}
		}
		if err = e.save(ctx, evidence, record{"phone_id": id, "items": items, "votes": selectPhone(tables["votes"], id)}); err != nil {
			return nil, err
		}
		if err = e.save(ctx, events, record{"phone_id": id, "visits": visits, "encounters": encounters, "trips": selectPhone(tables["departures"], id)}); err != nil {
			return nil, err
		}
		doc := record{"phone_id": id, "as_of_date": e.date, "places": places, "evidence_path": evidence, "rhythm": selectPhone(tables["rhythm"], id), "predictions": selectPhone(tables["next_place"], id)}
		for _, row := range selectPhone(tables["claims"], id) {
			if row["ordinal"] == float64(1) {
				row["candidate_id"] = row["place_id"]
				row["claim_id"] = "home-" + id
				row["evidence_path"] = evidence
				doc["home"] = row
			}
		}
		for _, row := range selectPhone(tables["workplaces"], id) {
			doc["work"] = row
		}
		if err = e.save(ctx, profile, doc); err != nil {
			return nil, err
		}
		phones = append(phones, record{"phone_id": id, "profile": profile, "events": events, "gps_days": days[id]})
	}
	return phones, nil
}
