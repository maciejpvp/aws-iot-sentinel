// Package demo produces synthetic fixtures for local replay. No schedule enters the worker.
package demo

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

const JobKey = "control/nyc/clean-job.json"

type xy [2]float64
type path []xy
type commute struct {
	Weekday path `json:"weekday"`
	Weekend path `json:"weekend"`
}

func (p path) at(f float64) xy {
	if f <= 0 {
		return p[0]
	}
	if f >= 1 {
		return p[len(p)-1]
	}
	length := func(i int) float64 { return math.Hypot((p[i][0]-p[i-1][0])*0.758, p[i][1]-p[i-1][1]) }
	var d float64
	for i := 1; i < len(p); i++ {
		d += length(i)
	}
	remaining := f * d
	for i := 1; i < len(p); i++ {
		n := length(i)
		if remaining <= n && n > 0 {
			t := remaining / n
			return xy{p[i-1][0]*(1-t) + p[i][0]*t, p[i-1][1]*(1-t) + p[i][1]*t}
		}
		remaining -= n
	}
	return p[len(p)-1]
}

func Generate(ctx context.Context, dst jobs.Destination) error {
	data, err := os.ReadFile("testdata/nyc/paths.json")
	if err != nil {
		return err
	}
	var paths []commute
	if err = json.Unmarshal(data, &paths); err != nil {
		return err
	}
	rules := configs.Baseline()
	loc, err := time.LoadLocation(rules.Timezone)
	if err != nil {
		return err
	}
	req := v1.CleanRequest{SchemaVersion: 1, RunID: "nyc", ReleaseID: "v01", AttemptID: "a01", RulesVersion: rules.Version,
		InputManifest: "control/nyc/raw.json", FromLocalDate: "2026-02-02", UntilLocalDate: "2026-03-04"}
	m := v1.InputManifest{SchemaVersion: 1, RunID: req.RunID, Source: "fixture", Timezone: rules.Timezone}
	begin, _ := time.ParseInLocation(time.DateOnly, req.FromLocalDate, loc)
	end, _ := time.ParseInLocation(time.DateOnly, req.UntilLocalDate, loc)
	rng := rand.New(rand.NewPCG(42, 1))
	roster := Devices()
	var buf bytes.Buffer
	for t := begin; t.Before(end); t = t.Add(5 * time.Minute) {
		if err := ctx.Err(); err != nil {
			return err
		}
		buf.Reset()
		for i := -1; i < Population; i++ {
			if i == 41 {
				continue
			}
			index := max(i, 0)
			id := fmt.Sprintf("p%03d", index+1)
			if i == -1 {
				id = "p042"
			} else if i == 0 {
				id = "p017"
			} else if i == 16 {
				id = "p001"
			}
			device, ok := roster[id]
			if !ok {
				return fmt.Errorf("unassigned fixture device")
			}
			route := paths[index%len(paths)].Weekday
			day := int(t.Sub(begin).Hours() / 24)
			start := 8*60 + (index * 19 % 46) - 18 + (day*7+index*3)%11
			back := 17*60 + (index * 13 % 60)
			if index == 0 {
				start = 8*60 + (day*7)%11
				back = 17*60 + 15
			}
			if t.Weekday() == time.Saturday || t.Weekday() == time.Sunday || (day+index)%13 == 0 {
				route = paths[index%len(paths)].Weekend
				start += 170
				back -= 100
			}
			if i == -1 && day%4 == 0 {
				route = paths[2].Weekday
				start += 24
			}
			if index >= len(paths) {
				shift := index*53%241 - 120
				start += shift
				back += shift + index*17%61 - 30
			}
			duration := 22 + index%9
			for second := 0; second < 300; second += 15 {
				instant := t.Add(time.Duration(second) * time.Second)
				minute := instant.Hour()*60 + instant.Minute()
				f := min(1.0, max(0.0, float64(min(minute-start, back+duration-minute)*60+instant.Second())/float64(duration*60)))
				if minute >= back {
					f = max(0, 1-float64((minute-back)*60+instant.Second())/float64(duration*60))
				}
				if (f == 0 || f == 1) && second%30 != 0 {
					continue
				}
				if index == 6 && minute >= 730 && minute < 761 {
					continue
				}
				if index >= len(paths) {
					// Vary endpoints along the street polyline without shifting tracks off the road.
					a, b := float64(1+index%7)*.024, 1-float64(1+index%9)*.021
					if index%2 == 1 {
						a, b = b, a
					}
					f = a + (b-a)*f
				}
				p := route.at(f)
				accuracy := float64(6 + rng.IntN(10))
				if rng.IntN(160) == 0 {
					accuracy = 42
				}
				delta := 0.0
				if i == -1 {
					delta = 0.00008
				}
				row := v1.Position{PhoneID: device.ID, MeasuredMS: instant.UnixMilli(), AccuracyM: accuracy,
					LonDeg: math.Round((p[0]+delta+rng.NormFloat64()*.000021)*1e7) / 1e7,
					LatDeg: math.Round((p[1]+rng.NormFloat64()*.000017)*1e7) / 1e7}
				b, err := json.Marshal(row)
				if err != nil {
					return err
				}
				buf.Write(b)
				buf.WriteByte('\n')
			}
		}
		available := t.Add(5 * time.Minute)
		key := "raw/positions/v1/ingest_date=" + available.UTC().Format(time.DateOnly) + "/" + available.UTC().Format("1504") + ".ndjson"
		if err := dst.Create(ctx, key, bytes.NewReader(buf.Bytes())); err != nil {
			return err
		}
		m.Objects = append(m.Objects, v1.RawObject{Key: key, AvailableMS: available.UnixMilli(), SHA256: fmt.Sprintf("%x", sha256.Sum256(buf.Bytes()))})
	}
	for key, value := range map[string]any{req.InputManifest: m, JobKey: req} {
		data, err := json.Marshal(value)
		if err != nil {
			return err
		}
		if err = dst.Create(ctx, key, bytes.NewReader(data)); err != nil {
			return err
		}
	}
	return nil
}
