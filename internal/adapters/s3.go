package adapters

import (
	"context"
	"io"
	"io/fs"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type S3 struct {
	Prefix string
	Client *s3.Client
	Bucket string
}

func (s S3) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	if !v1.ValidObjectKey(key) {
		return nil, fs.ErrInvalid
	}
	key = s.Prefix + key
	result, err := s.Client.GetObject(ctx, &s3.GetObjectInput{Bucket: &s.Bucket, Key: &key})
	if err != nil {
		return nil, err
	}
	return result.Body, nil
}

func (s S3) Create(ctx context.Context, key string, body io.ReadSeeker) error {
	if !v1.ValidObjectKey(key) {
		return fs.ErrInvalid
	}
	key = s.Prefix + key
	_, err := s.Client.PutObject(ctx, &s3.PutObjectInput{Bucket: &s.Bucket, Key: &key, Body: body, IfNoneMatch: aws.String("*")})
	return err
}

// Exists uses a scoped list because GetObject can return 403 for a missing key.
func (s S3) Exists(ctx context.Context, key string) (bool, error) {
	if !v1.ValidObjectKey(key) {
		return false, fs.ErrInvalid
	}
	key = s.Prefix + key
	page, err := s.Client.ListObjectsV2(ctx, &s3.ListObjectsV2Input{
		Bucket: &s.Bucket, Prefix: &key, MaxKeys: aws.Int32(1),
	})
	if err != nil {
		return false, err
	}
	return len(page.Contents) > 0 && aws.ToString(page.Contents[0].Key) == key, nil
}
