package adapters

import (
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// Attempt maps replay's relative names to an isolated execution. Raw and Clean
// remain in the lake. Athena UNLOAD emits zero or more gzip JSON parts.
type Attempt struct {
	S3
	Prefix string
}

func (a Attempt) Create(ctx context.Context, key string, body io.ReadSeeker) error {
	return a.S3.Create(ctx, a.Prefix+key, body)
}

func (a Attempt) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	if strings.HasPrefix(key, "sql/") {
		r, w := io.Pipe()
		go func() { w.CloseWithError(a.unload(ctx, strings.TrimSuffix(key, ".jsonl")+"/", w)) }()
		return r, nil
	}
	if strings.HasPrefix(key, "features/") || strings.HasPrefix(key, "published/") {
		key = a.Prefix + key
	}
	return a.S3.Open(ctx, key)
}

func (a Attempt) unload(ctx context.Context, path string, w io.Writer) error {
	pages := s3.NewListObjectsV2Paginator(a.Client, &s3.ListObjectsV2Input{Bucket: &a.Bucket, Prefix: aws.String(a.Prefix + path)})
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return err
		}
		for _, part := range page.Contents {
			f, err := a.S3.Open(ctx, *part.Key)
			if err != nil {
				return err
			}
			z, err := gzip.NewReader(f)
			if err == nil {
				_, err = io.Copy(w, z)
				z.Close()
			}
			f.Close()
			if err != nil {
				return fmt.Errorf("invalid Athena output: %w", err)
			}
			if _, err = io.WriteString(w, "\n"); err != nil {
				return err
			}
		}
	}
	return nil
}
