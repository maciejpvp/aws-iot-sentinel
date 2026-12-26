package adapters

import (
	"context"
	"errors"
	"fmt"
	"path"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/glue"
	"github.com/aws/aws-sdk-go-v2/service/glue/types"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

type GlueAPI interface {
	GetTable(context.Context, *glue.GetTableInput, ...func(*glue.Options)) (*glue.GetTableOutput, error)
	CreatePartition(context.Context, *glue.CreatePartitionInput, ...func(*glue.Options)) (*glue.CreatePartitionOutput, error)
	GetPartition(context.Context, *glue.GetPartitionInput, ...func(*glue.Options)) (*glue.GetPartitionOutput, error)
}

type Catalog struct {
	Client                  GlueAPI
	Bucket, Database, Table string
}

// Register only indexes the winning attempt. Never retarget an existing partition.
func (c Catalog) Register(ctx context.Context, m v1.CleanManifest) error {
	if err := m.ValidatePartitions(); err != nil {
		return err
	}

	result, err := c.Client.GetTable(ctx, &glue.GetTableInput{DatabaseName: &c.Database, Name: &c.Table})
	if err != nil {
		return err
	}
	table := result.Table
	prefix := "s3://" + c.Bucket + "/"
	if table == nil || table.StorageDescriptor == nil || aws.ToString(table.StorageDescriptor.Location) != prefix+"clean/positions/v1/" || len(table.PartitionKeys) != 3 {
		return errors.New("unexpected Glue table")
	}
	for i, key := range []string{"run_id", "release_id", "event_date"} {
		if aws.ToString(table.PartitionKeys[i].Name) != key || aws.ToString(table.PartitionKeys[i].Type) != "string" {
			return errors.New("unexpected Glue partition schema")
		}
	}
	for _, p := range m.Partitions {
		desc := *table.StorageDescriptor
		desc.Location = aws.String(prefix + path.Dir(p.Key) + "/")
		values := []string{m.RunID, m.ReleaseID, p.EventDate}
		_, err = c.Client.CreatePartition(ctx, &glue.CreatePartitionInput{DatabaseName: &c.Database, TableName: &c.Table,
			PartitionInput: &types.PartitionInput{StorageDescriptor: &desc, Values: values}})
		if err == nil {
			continue
		}
		var exists *types.AlreadyExistsException
		if !errors.As(err, &exists) {
			return err
		}
		current, err := c.Client.GetPartition(ctx, &glue.GetPartitionInput{DatabaseName: &c.Database, TableName: &c.Table, PartitionValues: values})
		if err != nil {
			return err
		}
		if current.Partition == nil || current.Partition.StorageDescriptor == nil || aws.ToString(current.Partition.StorageDescriptor.Location) != *desc.Location {
			return fmt.Errorf("%w: partition %s points to another attempt", jobs.ErrConflict, p.EventDate)
		}
	}
	return nil
}
