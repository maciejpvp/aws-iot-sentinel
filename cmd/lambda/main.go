package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log"
	"os"
	"time"
	_ "time/tzdata"

	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/observability"
)

// Lambda exposes the concrete error type to Step Functions.
type DataError struct{ error }
type ConflictError struct{ error }
type StorageError struct{ error }

func controlError(err error) error {
	class, _ := jobs.Classify(err)
	switch class {
	case jobs.NoError:
		return nil
	case jobs.InvalidData:
		return DataError{jobs.ErrInvalid}
	case jobs.Conflict:
		return ConflictError{jobs.ErrConflict}
	default:
		return StorageError{errors.New("storage operation failed")}
	}
}

func main() {
	cfg, err := config.LoadDefaultConfig(context.Background(), config.WithRetryMaxAttempts(3))
	if err != nil {
		log.Fatal("invalid configuration")
	}
	store := adapters.S3{Client: s3.NewFromConfig(cfg), Bucket: os.Getenv("BUCKET")}
	if store.Client.Options().BaseEndpoint != nil || store.Bucket == "" || cfg.Region == "" {
		log.Fatal("invalid AWS target")
	}
	name := os.Getenv("HANDLER")
	switch name {
	case "prepare":
		db := os.Getenv("DATABASE")
		lambda.Start(func(ctx context.Context, in struct {
			Input     v1.WorkflowInput
			Execution string
		}) (jobs.Plan, error) {
			logger := observability.Start(os.Stdout, "prepare")
			var id [16]byte
			rand.Read(id[:])
			p, err := jobs.Prepare(ctx, store, in.Input, in.Execution, store.Bucket, db, fmt.Sprintf("%x", id))
			logger.SetIDs(p.IDs)
			logger.Finish(err)
			if err != nil {
				return jobs.Plan{}, controlError(err)
			}
			return p, nil
		})
	case "activate":
		lambda.Start(func(ctx context.Context, in struct {
			Prefix, Expected string
			IDs              jobs.ReleaseIDs
		}) error {
			logger := observability.Start(os.Stdout, "activate")
			changed, err := store.Activate(ctx, in.Prefix, in.Expected)
			logger.SetIDs(in.IDs)
			logger.SetPublished(changed)
			logger.Finish(err)
			return controlError(err)
		})
	default:
		e, ok := v1.Endpoints()[name]
		if !ok || name != e.Handler {
			log.Fatal("unknown operation")
		}
		poi, err := os.ReadFile("poi.json")
		if err != nil {
			log.Fatal("missing geography")
		}
		a := api{endpoint: e, store: store, poi: poi, now: time.Now, ttl: 30 * time.Second}
		lambda.Start(a.handle)
	}
}
