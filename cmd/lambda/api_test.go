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
	"time"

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

type pointerFault struct {
	objects
	status, reads int
}

func (f *pointerFault) Do(r *http.Request) (*http.Response, error) {
	if r.URL.Path == "/lake/published/active.json" {
		f.reads++
		if f.status != 0 {
			return &http.Response{StatusCode: f.status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
		}
	}
	return f.objects.Do(r)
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
	clock := time.Unix(1000, 0)
	fault := &pointerFault{objects: o}
	a := api{now: func() time.Time { return clock }, endpoint: e, store: adapters.S3{Client: s3.New(s3.Options{Region: "us-east-1", UsePathStyle: true, HTTPClient: fault, RetryMaxAttempts: 1, Credentials: aws.AnonymousCredentials{}}), Bucket: "lake"}}
	release := "work/id/published/r/v/"
	stale := "false"
	check := func(code int) string {
		t.Helper()
		res, err := a.handle(t.Context(), r)
		if err != nil || res.StatusCode != code || !strings.Contains(res.Headers["Cache-Control"], "no-store") {
			t.Fatal(res.StatusCode, err)
		}
		if code != 200 {
			return ""
		}
		if res.Headers["X-Release-ID"] != release || res.Headers["X-Release-Stale"] != stale {
			t.Fatal(res.Headers)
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
	check(200)
	if fault.reads != 2 {
		t.Fatal("baseline pointer reads", fault.reads)
	}
	a.ttl = 30 * time.Second
	fault.reads = 0
	a.cached = nil
	check(200)
	check(200)
	if fault.reads != 1 {
		t.Fatal("warm pointer reads", fault.reads)
	}
	clock = clock.Add(30*time.Second - time.Nanosecond)
	fault.status = 503
	check(200)
	if fault.reads != 1 {
		t.Fatal("read within TTL")
	}
	clock = clock.Add(time.Nanosecond)
	stale = "true"
	check(200)
	if fault.reads != 2 {
		t.Fatal("missed TTL boundary")
	}
	jwt.Claims["cognito:groups"] = "[devices]"
	check(503)
	jwt.Claims["cognito:groups"] = "[analysts]"
	clock = clock.Add(270*time.Second - time.Nanosecond)
	check(200)
	clock = clock.Add(time.Nanosecond)
	check(503)
	fault.status = 0
	stale = "false"
	check(200)
	r.Headers = map[string]string{"x-refresh-release": "1"}
	fault.status = 403
	check(503)
	fault.status = 503
	check(503)
	fault.status = 0
	check(200)
	const pointer = "/lake/published/active.json"
	saved := o[pointer]
	o[pointer] = saved + "garbage"
	check(503)
	o[pointer] = saved
	check(200)
	o[pointer] = strings.Replace(saved, "/v/", "/next/", 1)
	check(503)
	fault.status = 503
	check(503)
	fault.status = 0
	release = "work/id/published/r/next/"
	o["/lake/"+release+"aggregate.v1.gob"] = b.String()
	check(200)
	release = "work/id/published/r/v/"
	o[pointer] = saved
	check(200)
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
