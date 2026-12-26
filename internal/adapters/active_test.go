package adapters

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"

	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

type lake struct {
	active       string
	writes       int
	loseResponse bool
}

func (l *lake) Do(r *http.Request) (*http.Response, error) {
	body := `{"as_of_ms":20,"schema_version":2}`
	code := 200
	if strings.HasSuffix(r.URL.Path, pointer) {
		if r.Method == "PUT" {
			if l.active == "" && r.Header.Get("If-None-Match") != "*" || l.active != "" && r.Header.Get("If-Match") != "v1" {
				code = 412
			} else {
				raw, err := io.ReadAll(r.Body)
				if err != nil {
					return nil, err
				}
				l.active = string(raw)
				l.writes++
				if l.loseResponse {
					return nil, io.ErrUnexpectedEOF
				}
			}
		}
		body = l.active
		if code == 412 {
			body = "<Error><Code>PreconditionFailed</Code></Error>"
		}
	}
	return &http.Response{StatusCode: code, Header: http.Header{"Etag": {"v1"}}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
}

func TestActivation(t *testing.T) {
	l := &lake{}
	s := S3{Bucket: "lake", Client: s3.New(s3.Options{Region: "us-east-1", HTTPClient: l, Credentials: aws.AnonymousCredentials{}})}
	for _, step := range []struct {
		prefix, expected string
		want             error
	}{
		{"work/a/", "", nil}, {"work/a/", "", nil}, {"work/b/", "", jobs.ErrConflict}, {"work/b/", "work/x/", jobs.ErrConflict}, {"work/b/", "work/a/", nil}, {"work/b/", "work/a/", nil},
	} {
		before := l.writes
		if changed, err := s.Activate(t.Context(), step.prefix, step.expected); changed != (l.writes > before) || !errors.Is(err, step.want) {
			t.Fatal(step, err)
		}
	}
	if l.writes != 2 {
		t.Fatal(l.writes)
	}
	l.active = `{"prefix":"work/c/","schema_version":2,"as_of_ms":21}`
	if changed, err := s.Activate(t.Context(), "work/b/", "work/c/"); changed || !errors.Is(err, jobs.ErrConflict) {
		t.Fatal("rollback")
	}
}

func TestLostActivationResponse(t *testing.T) {
	l := &lake{loseResponse: true}
	s := S3{Bucket: "lake", Client: s3.New(s3.Options{Region: "us-east-1", HTTPClient: l, Credentials: aws.AnonymousCredentials{}, RetryMaxAttempts: 1})}
	for range 2 {
		if changed, err := s.Activate(t.Context(), "work/a/", ""); err != nil || changed || l.writes != 1 {
			t.Fatal("lost response must not duplicate publication", changed, err, l.writes)
		}
	}
}
