// Command seed writes only local source objects and the worker's input descriptors.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"flag"
	"fmt"
	"os"
	"time"
	_ "time/tzdata"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/demo"
	"github.com/maciejpvp/aws-iot-sentinel/internal/simulator"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "seed:", err)
		os.Exit(1)
	}
}
func run() error {
	var c simulator.Config
	dir := flag.String("output", "", "new local lake directory")
	preset := flag.String("preset", "development", "development, e2e, demo, showcase, stress")
	date := flag.String("start", "2026-01-05", "first local date")
	flag.IntVar(&c.People, "people", 0, "override population")
	flag.IntVar(&c.Days, "days", 0, "override local days")
	flag.IntVar(&c.Seconds, "seconds", 60, "base reporting interval (moving devices use at most 30 before variation)")
	flag.Uint64Var(&c.Seed, "seed", 42, "PCG seed")
	flag.StringVar(&c.Scope, "scope", "manhattan", "manhattan or midtown")
	flag.Float64Var(&c.Noise, "noise", 3, "GPS sigma in metres")
	flag.Float64Var(&c.Missing, "missing", .008, "loss probability")
	flag.Float64Var(&c.Duplicate, "duplicate", .002, "duplicate probability")
	flag.Float64Var(&c.Disorder, "disorder", .015, "hold until next observation probability")
	flag.Float64Var(&c.Delay, "delay", .0003, "three-hour delay probability")
	flag.Float64Var(&c.Outage, "outage", .06, "daily outage probability")
	flag.Float64Var(&c.Spread, "spread", 1, "device rate variation (0..1)")
	flag.Float64Var(&c.Jitter, "jitter", .14, "interval variation (0..1)")
	flag.BoolVar(&c.Large, "allow-large", false, "allow large local output")
	flag.Parse()
	sizes := map[string][2]int{"e2e": {25, 7}, "development": {100, 7}, "demo": {1000, 30}, "showcase": {10000, 90}, "stress": {100000, 7}}
	size, ok := sizes[*preset]
	if !ok || *dir == "" || flag.NArg() != 0 {
		return fmt.Errorf("provide -output and a valid -preset")
	}
	if c.People == 0 {
		c.People = size[0]
	}
	if c.Days == 0 {
		c.Days = size[1]
	}
	if err := c.Validate(); err != nil {
		return err
	}
	rules := configs.Baseline()
	loc, err := time.LoadLocation(rules.Timezone)
	if err != nil {
		return err
	}
	start, err := time.ParseInLocation(time.DateOnly, *date, loc)
	if err != nil || start.Year() < 2002 || start.Year() > 2284 {
		return fmt.Errorf("invalid v1 start date")
	}
	geo, err := os.ReadFile("testdata/nyc/district.geojson")
	if err != nil {
		return err
	}
	poi, err := os.ReadFile("testdata/nyc/poi.json")
	if err != nil {
		return err
	}
	if err = os.Mkdir(*dir, 0700); err != nil {
		return err
	}
	root, err := os.OpenRoot(*dir)
	if err != nil {
		return err
	}
	defer root.Close()
	dst := adapters.Files{Root: root}
	ctx := context.Background()
	m, err := simulator.Generate(ctx, dst, c, start, geo, poi)
	if err != nil {
		return err
	}
	req := v1.CleanRequest{SchemaVersion: 1, RunID: m.RunID, ReleaseID: "v01", AttemptID: "a01", RulesVersion: rules.Version, InputManifest: "control/nyc/raw.json", FromLocalDate: *date, UntilLocalDate: start.AddDate(0, 0, c.Days).Format(time.DateOnly)}
	raw, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if _, err = v1.DecodeManifest(raw); err != nil {
		return err
	}
	if *preset == "e2e" && fmt.Sprintf("%x", sha256.Sum256(raw)) != demo.E2ESHA256 {
		return fmt.Errorf("unexpected E2E manifest, refusing unpinned data")
	}
	if err = dst.Create(ctx, req.InputManifest, bytes.NewReader(raw)); err != nil {
		return err
	}
	job, err := json.Marshal(req)
	if err != nil {
		return err
	}
	if err = dst.Create(ctx, "control/nyc/clean-job.json", bytes.NewReader(job)); err != nil {
		return err
	}
	fmt.Printf("people=%d days=%d objects=%d input_sha256=%x\n", c.People, c.Days, len(m.Objects), sha256.Sum256(raw))
	return nil
}
