package main

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/gob"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/dashboard"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
)

type objects map[string]string

func (o objects) Do(r *http.Request) (*http.Response, error) {
	data, ok := o[r.URL.Path]
	status := 200
	if !ok {
		status = 404
	}
	return &http.Response{StatusCode: status, Header: http.Header{"Etag": {"v1"}}, Body: io.NopCloser(strings.NewReader(data)), Request: r}, nil
}

func TestGateway(t *testing.T) {
	jwt := &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{Claims: map[string]string{"token_use": "access", "cognito:groups": "[analysts]"}, Scopes: []string{"sentinel/analytics", "sentinel/devices"}}
	var r events.APIGatewayV2HTTPRequest
	r.RequestContext.Authorizer = &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{JWT: jwt}
	routes := v1.Endpoints()
	for name, e := range routes {
		r.RouteKey = e.Pattern()
		r.RequestContext.HTTP.Method = e.Method
		details, ok := access(e, r)
		if details || ok != (e.Scopes[0] == "sentinel/analytics") || e.Handler != name {
			t.Fatal(name)
		}
		jwt.Claims["cognito:groups"] = "[devices]"
		if d, ok := access(e, r); !ok || !d {
			t.Fatal(name)
		}
		jwt.Claims["cognito:groups"] = "[analysts]"
	}
	e := routes["population"]
	r.RouteKey = e.Pattern()
	r.RequestContext.HTTP.Method = e.Method
	r.RawPath = e.Endpoint
	doc := dashboard.Snapshot{Files: map[string]json.RawMessage{
		"manifest.json":    []byte(`{"days":[{}],"timezone":"UTC"}`),
		"district.geojson": []byte(`{"features":[{"properties":{"kind":"street","name":"Example Avenue"},"geometry":{"coordinates":[[-73.99,40.751],[-73.98,40.751]]}}]}`),
	}, View: population.View{Start: 3600000, End: 7200000}}
	var b bytes.Buffer
	if err := gob.NewEncoder(&b).Encode(doc); err != nil {
		t.Fatal(err)
	}
	o := objects{"/lake/published/active.json": `{"prefix":"work/id/published/r/v/","schema_version":3,"as_of_ms":1}`, "/lake/work/id/published/r/v/aggregate.v1.gob": b.String()}
	a := api{endpoint: e, store: adapters.S3{Client: s3.New(s3.Options{Region: "us-east-1", UsePathStyle: true, HTTPClient: o, Credentials: aws.AnonymousCredentials{}}), Bucket: "lake"}}
	check := func(code int) string {
		t.Helper()
		res, err := a.handle(t.Context(), r)
		if err != nil || res.StatusCode != code || !strings.Contains(res.Headers["Cache-Control"], "no-store") {
			t.Fatal(res.StatusCode, err)
		}
		if code != 200 {
			return ""
		}
		z, err := gzip.NewReader(base64.NewDecoder(base64.StdEncoding, strings.NewReader(res.Body)))
		if err != nil {
			t.Fatal(err)
		}
		defer z.Close()
		raw, err := io.ReadAll(z)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	if !strings.Contains(check(200), "Series") {
		t.Fatal("missing series")
	}
	r.RawQueryString = "device=p001"
	check(400)
	r.RawQueryString = ""
	jwt.Claims["cognito:groups"] = "[devices]"
	check(503)
	jwt.Scopes = nil
	check(403)
	jwt.Claims["token_use"] = "id"
	check(403)
}

func TestControlError(t *testing.T) {
	if controlError(nil) != nil {
		t.Fatal("successful invocation returned an error")
	}
	for cause, want := range map[error]string{
		jobs.ErrInvalid:     "DataError",
		jobs.ErrIncomplete:  "DataError",
		jobs.ErrConflict:    "ConflictError",
		io.ErrUnexpectedEOF: "StorageError",
	} {
		got := controlError(cause)
		if got == nil || reflect.TypeOf(got).Name() != want {
			t.Fatal(cause, got)
		}
	}
}
