package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-lambda-go/events"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/dashboard"
)

type api struct {
	endpoint v1.Endpoint
	store    adapters.S3
	poi      []byte
	active   v1.Active
	checked  time.Time
	now      func() time.Time
	ttl      time.Duration
	details  bool
	cached   http.Handler
}

func access(e v1.Endpoint, r events.APIGatewayV2HTTPRequest) (bool, bool) {
	auth := r.RequestContext.Authorizer
	if r.RouteKey != e.Pattern() || r.RequestContext.HTTP.Method != e.Method || auth == nil || auth.JWT == nil || auth.JWT.Claims["token_use"] != "access" {
		return false, false
	}
	jwt := auth.JWT
	groups := strings.FieldsFunc(jwt.Claims["cognito:groups"], func(r rune) bool { return strings.ContainsRune("[], \"", r) })
	details := slices.Contains(groups, "devices") && slices.Contains(jwt.Scopes, "sentinel/devices")
	analytics := (slices.Contains(groups, "analysts") || slices.Contains(groups, "devices")) && slices.Contains(jwt.Scopes, "sentinel/analytics")
	return details, len(e.Scopes) == 1 && (e.Scopes[0] == "sentinel/devices" && details || e.Scopes[0] == "sentinel/analytics" && analytics)
}

func (a *api) handle(ctx context.Context, r events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	headers := map[string]string{"Content-Type": "application/json", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
	fail := func(code int) (events.APIGatewayV2HTTPResponse, error) {
		return events.APIGatewayV2HTTPResponse{StatusCode: code, Headers: headers, Body: `{"error":"` + http.StatusText(code) + `"}`}, nil
	}
	details, ok := access(a.endpoint, r)
	if !ok {
		return fail(403)
	}
	if len(r.RawQueryString) > 8192 || len(r.Body) > 32768 || r.IsBase64Encoded || a.endpoint.Method == "GET" && r.Body != "" {
		return fail(400)
	}
	req, err := http.NewRequestWithContext(ctx, a.endpoint.Method, r.RawPath+"?"+r.RawQueryString, strings.NewReader(r.Body))
	if err != nil || req.URL.IsAbs() || req.URL.Path != r.RawPath {
		return fail(400)
	}
	now := a.now()
	aggregate := !details && (a.endpoint.Handler == "workspace" || a.endpoint.Handler == "population" || a.endpoint.Handler == "groups")
	age := now.Sub(a.checked)
	usable := aggregate && a.cached != nil && !a.details && age >= 0 && age < 5*time.Minute
	active := a.active
	stale := false
	if !usable || age >= a.ttl || r.Headers["x-refresh-release"] == "1" {
		current, _, err := a.store.Active(ctx)
		if err != nil {
			if !adapters.TransientRead(err) {
				a.cached = nil
				return fail(503)
			}
			if !usable || a.now().Sub(a.checked) >= 5*time.Minute {
				return fail(503)
			}
			stale = true
		} else {
			active = current
			a.checked = now
		}
	}
	headers["X-Release-ID"] = active.Prefix
	headers["X-Release-Stale"] = strconv.FormatBool(stale)
	if a.endpoint.Handler == "active" {
		if r.RawQueryString != "" || r.RawPath != a.endpoint.Endpoint {
			return fail(400)
		}
		raw, _ := json.Marshal(active)
		return events.APIGatewayV2HTTPResponse{StatusCode: 200, Headers: headers, Body: string(raw)}, nil
	}
	details = details && active.Version == 3
	if !details && a.endpoint.Scopes[0] == "sentinel/devices" {
		return fail(403)
	}
	if a.active != active || a.details != details || a.cached == nil {
		a.cached = nil
		src := a.store
		src.Prefix = active.Prefix
		doc, err := dashboard.Read(ctx, src, details)
		if err != nil {
			return fail(503)
		}
		h, err := doc.Handler(details, src, "", a.poi)
		if err != nil {
			return fail(503)
		}
		a.cached, a.active, a.details = h, active, details
	}
	w := httptest.NewRecorder()
	a.cached.ServeHTTP(w, req)
	if req.Pattern != a.endpoint.Pattern() && w.Code == 200 {
		return fail(403)
	}
	if w.Code != 200 {
		return fail(w.Code)
	}
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	if _, err = z.Write(w.Body.Bytes()); err != nil || z.Close() != nil {
		return fail(500)
	}
	if b.Len() > 4<<20 {
		return fail(413)
	}
	headers["Content-Encoding"] = "gzip"
	return events.APIGatewayV2HTTPResponse{StatusCode: 200, Headers: headers, Body: base64.StdEncoding.EncodeToString(b.Bytes()), IsBase64Encoded: true}, nil
}
