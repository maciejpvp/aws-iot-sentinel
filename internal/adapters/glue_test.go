package adapters

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/glue"
	"github.com/aws/aws-sdk-go-v2/service/glue/types"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type fakeGlue struct {
	table   *types.Table
	created *types.PartitionInput
	failure error
}

func (f *fakeGlue) GetTable(context.Context, *glue.GetTableInput, ...func(*glue.Options)) (*glue.GetTableOutput, error) {
	return &glue.GetTableOutput{Table: f.table}, nil
}

func (f *fakeGlue) CreatePartition(_ context.Context, in *glue.CreatePartitionInput, _ ...func(*glue.Options)) (*glue.CreatePartitionOutput, error) {
	if f.failure != nil {
		return nil, f.failure
	}
	if f.created != nil {
		return nil, &types.AlreadyExistsException{}
	}
	f.created = in.PartitionInput
	return &glue.CreatePartitionOutput{}, nil
}

func (f *fakeGlue) GetPartition(context.Context, *glue.GetPartitionInput, ...func(*glue.Options)) (*glue.GetPartitionOutput, error) {
	return &glue.GetPartitionOutput{Partition: &types.Partition{StorageDescriptor: f.created.StorageDescriptor}}, nil
}

func TestRegister(t *testing.T) {
	ctx := t.Context()
	table := &types.Table{StorageDescriptor: &types.StorageDescriptor{Location: aws.String("s3://lake/clean/positions/v1/"), InputFormat: aws.String("parquet")}}
	for _, key := range []string{"run_id", "release_id", "event_date"} {
		table.PartitionKeys = append(table.PartitionKeys, types.Column{Name: aws.String(key), Type: aws.String("string")})
	}
	f := &fakeGlue{table: table}
	c := Catalog{Client: f, Bucket: "lake", Database: "test", Table: "positions"}
	req := v1.CleanRequest{SchemaVersion: 1, RunID: "r01", ReleaseID: "v01", AttemptID: "a01"}
	const day = "2026-03-02"
	m := v1.CleanManifest{CleanRequest: req, RawRows: 4, CleanRows: 3, Duplicates: 1, Partitions: []v1.CleanPartition{{EventDate: day, SHA256: strings.Repeat("a", 64), Rows: 3, Key: req.PartitionKey(day)}}}
	f.failure = errors.New("access denied")
	if !errors.Is(c.Register(ctx, m), f.failure) {
		t.Fatal("ignored Glue failure")
	}
	f.failure = nil
	for range 2 {
		if err := c.Register(ctx, m); err != nil {
			t.Fatal(err)
		}
	}
	if !slices.Equal(f.created.Values, []string{"r01", "v01", day}) || *f.created.StorageDescriptor.InputFormat != "parquet" || *f.created.StorageDescriptor.Location != "s3://lake/clean/positions/v1/run_id=r01/release_id=v01/attempt_id=a01/event_date=2026-03-02/" {
		t.Fatal("wrong Glue partition")
	}
	m.AttemptID = "a02"
	if err := c.Register(ctx, m); err == nil {
		t.Fatal("accepted a stale key")
	}
	m.Partitions[0].Key = m.PartitionKey(day)
	if err := c.Register(ctx, m); err == nil {
		t.Fatal("replaced a registered location")
	}
	f.created = nil
	table.PartitionKeys[2].Name = aws.String("ingest_date")
	if err := c.Register(ctx, m); err == nil || f.created != nil {
		t.Fatal("accepted wrong partition schema")
	}
}
