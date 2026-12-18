package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/glue"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

func main() {
	if err := run(); err != nil {
		code := "IO_ERROR"
		for _, kind := range []error{jobs.ErrInvalid, jobs.ErrConflict, jobs.ErrIncomplete, context.Canceled, context.DeadlineExceeded} {
			if errors.Is(err, kind) {
				code = kind.Error()
				break
			}
		}
		fmt.Fprintln(os.Stderr, "worker failed:", code)
		os.Exit(1)
	}
}

func run() error {
	stage := flag.String("stage", "clean", "clean or features")
	date := flag.String("date", "", "local snapshot date for features")
	prefix := flag.String("prefix", "", "immutable output attempt for features")
	jobKey := flag.String("job", "", "relative Clean request key")
	input := flag.String("input", "", "local input directory")
	output := flag.String("output", "", "local output directory (default: new temporary directory)")
	bucket := flag.String("bucket", "", "S3 bucket for input and output")
	database := flag.String("database", "", "Glue database for committed Clean partitions")
	table := flag.String("table", "", "Glue table for committed Clean partitions")
	registerOnly := flag.Bool("register-only", false, "retry registration of the committed attempt")
	shards := flag.Int("shards", 4, "internal shards per UTC date")
	timeout := flag.Duration("timeout", 30*time.Minute, "job timeout")
	flag.Parse()
	switch *stage {
	case "clean":
		if *date != "" || *prefix != "" {
			return jobs.ErrInvalid
		}
	case "features":
		if *date == "" || *prefix == "" || *registerOnly || *database != "" || *table != "" {
			return jobs.ErrInvalid
		}
	default:
		return jobs.ErrInvalid
	}
	catalogEnabled := *database != "" && *table != ""
	if (*database == "") != (*table == "") || (catalogEnabled && *bucket == "") || (*registerOnly && !catalogEnabled) {
		return jobs.ErrInvalid
	}
	if *jobKey == "" || *timeout <= 0 || flag.NArg() != 0 || (*input == "") == (*bucket == "") || (*bucket != "" && *output != "") {
		flag.Usage()
		return jobs.ErrInvalid
	}
	base, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(base, *timeout)
	defer cancel()
	job := jobs.CleanJob{Rules: configs.Baseline(), Shards: *shards}
	var catalog adapters.Catalog
	if *bucket != "" {
		cfg, err := config.LoadDefaultConfig(ctx, config.WithRetryMaxAttempts(3))
		if err != nil {
			return err
		}
		client := s3.NewFromConfig(cfg)
		if client.Options().BaseEndpoint != nil || cfg.Region == "" {
			return jobs.ErrInvalid
		}
		if catalogEnabled {
			g := glue.NewFromConfig(cfg)
			if g.Options().BaseEndpoint != nil {
				return jobs.ErrInvalid
			}
			catalog = adapters.Catalog{Client: g, Bucket: *bucket, Database: *database, Table: *table}
		}
		store := adapters.S3{Client: client, Bucket: *bucket}
		job.Input, job.Output = store, store
	} else {
		in, err := os.OpenRoot(*input)
		if err != nil {
			return err
		}
		defer in.Close()
		if *output == "" {
			*output, err = os.MkdirTemp("", "sentinel-replay-*")
		} else {
			err = os.MkdirAll(*output, 0700)
		}
		if err != nil {
			return err
		}
		out, err := os.OpenRoot(*output)
		if err != nil {
			return err
		}
		defer out.Close()
		job.Input = adapters.Files{Root: in}
		job.Output = adapters.Files{Root: out}
		fmt.Println("output:", *output)
	}
	start := time.Now()
	if *stage == "features" {
		features := jobs.FeaturesJob{Input: job.Input, Output: job.Output, Rules: configs.BaselineMobility()}
		report, err := features.Run(ctx, *jobKey, *date, *prefix)
		fmt.Printf("stage=features visits=%d trips=%d routes=%d encounters=%d duration=%s\n", report.Visits, report.Trips, report.Routes, report.Encounters, time.Since(start))
		return err
	}
	execute := job.Run
	if *registerOnly {
		execute = job.Committed
	}
	m, err := execute(ctx, *jobKey)
	fmt.Printf("stage=clean run_id=%q release_id=%q attempt_id=%q raw=%d clean=%d duplicates=%d low_accuracy=%d duration=%s\n",
		m.RunID, m.ReleaseID, m.AttemptID, m.RawRows, m.CleanRows, m.Duplicates, m.LowAccuracy, time.Since(start))
	if err == nil {
		fmt.Println("manifest:", m.ManifestKey())
		if catalogEnabled {
			if err := catalog.Register(ctx, m); err != nil {
				fmt.Fprintln(os.Stderr, "stage=register status=failed")
				return err
			}
			fmt.Printf("stage=register partitions=%d\n", len(m.Partitions))
		}
	}
	return err
}
