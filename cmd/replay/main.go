// Command replay prepares the local synthetic release and runs the shared jobs.
package main

import (
	"context"
	"fmt"
	"os"
	"time"
	_ "time/tzdata"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/demo"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: replay STAGE DIRECTORY")
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	err := run(ctx, os.Args[1], os.Args[2])
	cancel()
	if err != nil {
		fmt.Fprintln(os.Stderr, "replay:", err)
		os.Exit(1)
	}
}
func run(ctx context.Context, stage, dir string) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	store := adapters.Files{Root: root}
	var lastDay string
	if stage == "features" || stage == "publish" {
		data, err := root.ReadFile(demo.JobKey)
		if err != nil {
			return err
		}
		req, err := v1.DecodeCleanRequest(data)
		if err != nil {
			return err
		}
		end, _ := time.Parse(time.DateOnly, req.UntilLocalDate)
		lastDay = end.AddDate(0, 0, -1).Format(time.DateOnly)
	}
	switch stage {
	case "verify":
		_, err := release.Load(ctx, store)
		return err
	case "sql":
		return sqlStage(ctx, root, trino(os.Getenv("TRINO_URL")))
	case "publish":
		geo, err := os.ReadFile("testdata/nyc/district.geojson")
		if err != nil {
			return err
		}
		pub := release.Publisher{SyntheticPin: os.Getenv("SENTINEL_SYNTHETIC_SHA256"), Source: store, Store: store, Rules: configs.BaselineMobility()}
		key, err := pub.Run(ctx, "control/nyc/v01/clean.json", lastDay, geo)
		if err != nil {
			return err
		}
		fmt.Println("stage=published manifest=" + key)
		return nil
	case "features":
		job := jobs.FeaturesJob{Input: store, Output: store, Rules: configs.BaselineMobility()}
		result, err := job.Run(ctx, "control/nyc/v01/clean.json", lastDay, "features")
		if err == nil {
			fmt.Printf("stage=features visits=%d trips=%d routes=%d encounters=%d\n", result.Visits, result.Trips, result.Routes, result.Encounters)
		}
		return err
	case "prepare":
		if err := demo.Generate(ctx, store); err != nil {
			return err
		}
		fallthrough
	case "clean":
		job := jobs.CleanJob{Input: store, Output: store, Rules: configs.Baseline(), Shards: 8}
		m, err := job.Run(ctx, demo.JobKey)
		if err != nil {
			return err
		}
		fmt.Printf("stage=clean raw=%d clean=%d partitions=%d\n", m.RawRows, m.CleanRows, len(m.Partitions))
		return nil
	}
	return fmt.Errorf("unknown replay stage")
}
