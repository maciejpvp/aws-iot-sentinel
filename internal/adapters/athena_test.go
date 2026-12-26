package adapters

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type unloadParts struct{ bad bool }

func (p unloadParts) Do(r *http.Request) (*http.Response, error) {
	var b bytes.Buffer
	if r.URL.Query().Get("list-type") == "2" {
		b.WriteString("<ListBucketResult><Contents><Key>work/x/sql/hourly/a</Key></Contents><Contents><Key>work/x/sql/hourly/b</Key></Contents></ListBucketResult>")
	} else if !p.bad {
		z := gzip.NewWriter(&b)
		io.WriteString(z, `{"hour_ms":1}`)
		z.Close()
	}
	return &http.Response{Request: r, ContentLength: int64(b.Len()), StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(&b)}, nil
}

func TestUnload(t *testing.T) {
	for _, bad := range []bool{false, true} {
		s := Attempt{S3: S3{Bucket: "lake", Client: s3.New(s3.Options{Region: "us-east-1", HTTPClient: unloadParts{bad}, Credentials: aws.AnonymousCredentials{}})}, Prefix: "work/x/"}
		f, err := s.Open(t.Context(), "sql/hourly.jsonl")
		if err != nil {
			t.Fatal(err)
		}
		raw, err := io.ReadAll(f)
		f.Close()
		if bad != (err != nil) || !bad && strings.Count(string(raw), "hour_ms") != 2 {
			t.Fatal(string(raw), err)
		}
	}
}

func TestExistsRequiresExactKey(t *testing.T) {
	s := S3{Bucket: "lake", Client: s3.New(s3.Options{Region: "us-east-1", HTTPClient: unloadParts{}, Credentials: aws.AnonymousCredentials{}})}
	for key, want := range map[string]bool{"work/x/sql/hourly/a": true, "work/x/sql/hourly": false} {
		if got, err := s.Exists(t.Context(), key); err != nil || got != want {
			t.Fatal(key, got, err)
		}
	}
}
