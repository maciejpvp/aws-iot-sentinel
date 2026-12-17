package v1

import (
	"encoding/json/v2"
	"strings"
	"testing"
)

func TestPositionRoundTrip(t *testing.T) {
	for _, p := range []Position{
		{"p017", 1772452800000, 0, 0, 10},
		{"p017", 1772452800000, -90, 180, 0.1},
		{"p017", 1772452800000, 90, -180, 31},
	} {
		data, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		if got, err := DecodePosition(data); err != nil || got != p {
			t.Fatal("position round trip failed", err)
		}
	}
}

func TestInvalidPosition(t *testing.T) {
	const input = `{"phone_id":"private","measured_ms":1772452800000,"lat_deg":40,"lon_deg":-74,"accuracy_m":10}`
	for _, tc := range []struct{ name, old, replacement string }{
		{"empty ID", "private", ""},
		{"topic separator", "private", "a/b"},
		{"seconds", "1772452800000", "1772452800"},
		{"microseconds", "1772452800000", "1772452800000000"},
		{"latitude", ":40", ":90.1"},
		{"longitude", ":-74", ":-181"},
		{"missing latitude", `"lat_deg":40,`, ""},
		{"null longitude", ":-74", ":null"},
		{"string", ":40", `:"40"`},
		{"nonpositive", ":10", ":0"},
		{"overflow", ":10", ":1e400"},
		{"duplicate", ":40", `:40,"lat_deg":45`},
		{"case", "phone_id", "Phone_id"},
		{"extra", "}", `,"run_id":"r01"}`},
		{"invalid UTF-8", "private", "\xff"},
		{"trailing data", "}", "}{}"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := strings.Replace(input, tc.old, tc.replacement, 1)
			_, err := DecodePosition([]byte(data))
			if err == nil || strings.Contains(err.Error(), "private") {
				t.Fatal("expected a safe validation error")
			}
		})
	}
}
