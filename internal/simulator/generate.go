package simulator

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

type Config struct {
	People, Days, Seconds               int
	Seed                                uint64
	Scope                               string
	Noise, Missing, Duplicate, Disorder float64
	Delay, Outage, Spread, Jitter       float64
	Large                               bool
}

func (cfg Config) Validate() error {
	if cfg.People < 1 || cfg.People > 1000000 || cfg.Days < 1 || cfg.Days > 366 ||
		cfg.Seconds < 1 || cfg.Seconds > 3600 ||
		cfg.Scope != "manhattan" && cfg.Scope != "midtown" || !(cfg.Noise >= 0 && cfg.Noise <= 500) {
		return errors.New("invalid size, duration, interval, scope or GPS noise")
	}
	for _, p := range []float64{cfg.Missing, cfg.Duplicate, cfg.Disorder, cfg.Delay, cfg.Outage, cfg.Spread, cfg.Jitter} {
		if !(p >= 0 && p <= 1) {
			return errors.New("invalid probability or variation")
		}
	}
	if !cfg.Large && (cfg.People >= 10000 || int64(cfg.People)*int64(cfg.Days)*86400/int64(cfg.Seconds) > 40000000) {
		return errors.New("large local simulation requires -allow-large")
	}
	return nil
}

func Generate(ctx context.Context, dst jobs.Destination, cfg Config, start time.Time, geo, poi []byte) (v1.InputManifest, error) {
	m := v1.InputManifest{SchemaVersion: 1, RunID: "nyc", Source: "fixture", Timezone: start.Location().String()}
	if err := cfg.Validate(); err != nil {
		return m, err
	}
	if err := ctx.Err(); err != nil {
		return m, err
	}
	c, err := streets(geo, poi, cfg.Scope)
	if err != nil {
		return m, err
	}
	people, registry := c.population(cfg)
	data, err := json.Marshal(registry)
	if err != nil {
		return m, err
	}
	if err = dst.Create(ctx, v1.EntityKey, bytes.NewReader(data)); err != nil {
		return m, err
	}
	m.EntitiesSHA256 = fmt.Sprintf("%x", sha256.Sum256(data))
	weather := rand.New(rand.NewPCG(cfg.Seed, 0))
	var batches [2]bytes.Buffer
	flush := func(i int, until time.Time) error {
		b := &batches[i]
		if b.Len() == 0 {
			return nil
		}
		when := until.Add(time.Duration(i) * 3 * time.Hour)
		key := fmt.Sprintf("raw/positions/v1/ingest_date=%s/%08d.ndjson", when.UTC().Format(time.DateOnly), len(m.Objects))
		if err := dst.Create(ctx, key, bytes.NewReader(b.Bytes())); err != nil {
			return err
		}
		m.Objects = append(m.Objects, v1.RawObject{Key: key, AvailableMS: when.UnixMilli(), SHA256: fmt.Sprintf("%x", sha256.Sum256(b.Bytes()))})
		b.Reset()
		return nil
	}
	for day := range cfg.Days {
		date := start.AddDate(0, 0, day)
		end := date.AddDate(0, 0, 1)
		rain := weather.Float64() < .26
		for j := range people {
			p := &people[j]
			p.schedule(c, date, day, rain)
			for _, d := range p.devices {
				d.off, d.until = 0, 0
				if d.rng.Float64() < cfg.Outage {
					d.off = date.Add(time.Duration(d.rng.IntN(20)) * time.Hour).UnixMilli()
					d.until = d.off + int64(30+d.rng.IntN(210))*60000
				}
			}
		}
		for t := date; t.Before(end); t = t.Add(15 * time.Minute) {
			until := t.Add(15 * time.Minute)
			for j := range people {
				if err := ctx.Err(); err != nil {
					return m, err
				}
				p := &people[j]
				if p.role == "tourist" && (day < p.arrival || day >= p.arrival+5) {
					continue
				}
				for _, d := range p.devices {
					r := d.rng
					d.next = max(d.next, t.UnixMilli())
					var held []byte
					for d.next < until.UnixMilli() {
						ms := d.next
						pt, moving := p.position(ms)
						interval := cfg.Seconds
						if moving {
							interval = min(interval, 30)
						}
						d.next += max(1000, int64(float64(interval*1000)*d.rate*(1+cfg.Jitter*(r.Float64()-.5))))
						if ms >= d.off && ms < d.until || r.Float64() < cfg.Missing {
							continue
						}
						sigma := cfg.Noise
						if r.IntN(150) == 0 {
							sigma *= 7
						}
						row := v1.Position{
							PhoneID: d.id, MeasuredMS: ms, AccuracyM: max(1, 2*sigma),
							LonDeg: math.Round((pt[0]+r.NormFloat64()*sigma/84460)*1e7) / 1e7,
							LatDeg: math.Round((pt[1]+r.NormFloat64()*sigma/111050)*1e7) / 1e7,
						}
						line, err := json.Marshal(row)
						if err != nil {
							return m, err
						}
						line = append(line, '\n')
						i := 0
						if r.Float64() < cfg.Delay {
							i = 1
						}
						b := &batches[i]
						if r.Float64() < cfg.Duplicate {
							b.Write(line)
						}
						if i == 0 && held == nil && r.Float64() < cfg.Disorder {
							held = line
							continue
						}
						b.Write(line)
						if i == 0 && held != nil {
							b.Write(held)
							held = nil
						}
					}
					batches[0].Write(held)
					for i := range batches {
						if batches[i].Len() >= 64<<20 {
							if err := flush(i, until); err != nil {
								return m, err
							}
						}
					}
				}
			}
			for i := range batches {
				if err := flush(i, until); err != nil {
					return m, err
				}
			}
		}
	}
	return m, nil
}
