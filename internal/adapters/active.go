package adapters

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"regexp"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/smithy-go"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

const pointer = "published/active.json"

// Only transport timeouts and explicit retryable service responses permit stale reads.
func TransientRead(err error) bool {
	var response interface{ HTTPStatusCode() int }
	if errors.As(err, &response) {
		switch response.HTTPStatusCode() {
		case 429, 500, 502, 503, 504:
			return true
		}
		return false
	}
	var timeout net.Error
	return errors.As(err, &timeout) && timeout.Timeout()
}

var activePath = regexp.MustCompile(`^work/[a-zA-Z0-9_-]+/(published/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+/)?$`)

func (s S3) Active(ctx context.Context) (v1.Active, *string, error) {
	var current v1.Active
	obj, err := s.Client.GetObject(ctx, &s3.GetObjectInput{Bucket: &s.Bucket, Key: aws.String(pointer)})
	if err != nil {
		return current, nil, err
	}
	defer obj.Body.Close()
	data, err := io.ReadAll(io.LimitReader(obj.Body, 4097))
	if err != nil {
		return current, nil, err
	}
	if len(data) > 4096 || json.Unmarshal(data, &current) != nil || (current.Version != 2 && current.Version != 3) || !activePath.MatchString(current.Prefix) || current.Cutoff <= 0 || obj.ETag == nil {
		return current, nil, jobs.ErrInvalid
	}
	return current, obj.ETag, nil
}

// Activate only moves the pointer if the caller observed the preceding release.
func (s S3) Activate(ctx context.Context, prefix, expected string) (bool, error) {
	if !activePath.MatchString(prefix) {
		return false, jobs.ErrInvalid
	}
	f, err := s.Open(ctx, prefix+"manifest.json")
	if err != nil {
		return false, err
	}
	defer f.Close()
	var next v1.Active
	data, err := io.ReadAll(io.LimitReader(f, (16<<20)+1))
	if err != nil {
		return false, err
	}
	if len(data) > 16<<20 || json.Unmarshal(data, &next) != nil || next.Cutoff <= 0 || (next.Version != 2 && next.Version != 3) {
		return false, jobs.ErrInvalid
	}
	next.Prefix = prefix
	var etag *string
	if expected != "" {
		old, tag, err := s.Active(ctx)
		if err != nil {
			return false, err
		}
		if old == next {
			return false, nil
		}
		if old.Prefix != expected || old.Cutoff > next.Cutoff {
			return false, jobs.ErrConflict
		}
		etag = tag
	}
	data, err = json.Marshal(next)
	if err != nil {
		return false, err
	}
	put := &s3.PutObjectInput{Bucket: &s.Bucket, Key: aws.String(pointer), Body: bytes.NewReader(data), IfMatch: etag}
	if etag == nil {
		put.IfNoneMatch = aws.String("*")
	}
	_, err = s.Client.PutObject(ctx, put)
	if err != nil {
		if current, _, e := s.Active(ctx); e == nil && current == next {
			return false, nil
		}
		var api smithy.APIError
		if errors.As(err, &api) && (api.ErrorCode() == "PreconditionFailed" || api.ErrorCode() == "ConditionalRequestConflict") {
			return false, jobs.ErrConflict
		}
	}
	return err == nil, err
}
