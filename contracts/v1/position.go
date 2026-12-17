// Package v1 defines the wire contracts for Sentinel inputs.
package v1

import (
	"encoding/json/v2"
	"errors"
	"strings"
)

// Position is the complete MQTT payload and one Raw record.
type Position struct {
	PhoneID    string  `json:"phone_id"`
	MeasuredMS int64   `json:"measured_ms"`
	LatDeg     float64 `json:"lat_deg"`
	LonDeg     float64 `json:"lon_deg"`
	AccuracyM  float64 `json:"accuracy_m"`
}

// DecodePosition rejects missing coordinates even though zero is valid.
// Never include the source record or a decoder error with raw values in logs.
func DecodePosition(data []byte) (Position, error) {
	var p struct {
		Position
		LatDeg *float64 `json:"lat_deg"`
		LonDeg *float64 `json:"lon_deg"`
	}
	if err := json.Unmarshal(data, &p, json.RejectUnknownMembers(true)); err != nil {
		return Position{}, errors.New("invalid position JSON")
	}
	switch {
	case !validID(p.PhoneID):
		return Position{}, errors.New("invalid phone_id")
	case !unixMillis(p.MeasuredMS):
		return Position{}, errors.New("invalid measured_ms")
	case p.LatDeg == nil || *p.LatDeg < -90 || *p.LatDeg > 90:
		return Position{}, errors.New("invalid lat_deg")
	case p.LonDeg == nil || *p.LonDeg < -180 || *p.LonDeg > 180:
		return Position{}, errors.New("invalid lon_deg")
	case p.AccuracyM <= 0:
		return Position{}, errors.New("invalid accuracy_m")
	}
	p.Position.LatDeg, p.Position.LonDeg = *p.LatDeg, *p.LonDeg
	return p.Position, nil
}

// Synthetic v1 inputs use 13-digit Unix milliseconds.
func unixMillis(ms int64) bool {
	return ms >= 1_000_000_000_000 && ms < 10_000_000_000_000
}

func validID(id string) bool {
	return id != "" && id != "." && id != ".." && strings.TrimSpace(id) == id &&
		!strings.ContainsAny(id, "/\\+#\x00\r\n")
}
