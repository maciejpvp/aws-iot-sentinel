package adapters

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type mqttPages struct{ t *testing.T }

func (p mqttPages) Do(r *http.Request) (*http.Response, error) {
	q := r.URL.Query()
	if q.Get("prefix") != "raw/positions/v1/ingest_date=" {
		p.t.Fatal("wrong Raw prefix")
	}
	body := "<ListBucketResult>"
	switch q.Get("continuation-token") {
	case "":
		body += "<IsTruncated>true</IsTruncated><NextContinuationToken>second</NextContinuationToken><Contents><Key>raw/positions/v1/ingest_date=2026-03-08/fixture/a</Key></Contents>"
	case "second":
		body += "<Contents><Key>raw/positions/v1/ingest_date=2026-03-08/mqtt/b</Key><LastModified>2026-03-08T06:00:00.000Z</LastModified></Contents>"
	default:
		p.t.Fatal("wrong token")
	}
	body += "</ListBucketResult>"
	return &http.Response{Request: r, StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestMQTTListing(t *testing.T) {
	s := S3{Bucket: "lake", Client: s3.New(s3.Options{Region: "us-east-1", HTTPClient: mqttPages{t}, Credentials: aws.AnonymousCredentials{}})}
	got, err := s.MQTT(t.Context())
	if err != nil || len(got) != 1 || !strings.HasSuffix(got[0].Key, "/mqtt/b") || got[0].AvailableMS != 1772949600000 {
		t.Fatal(got, err)
	}
}
