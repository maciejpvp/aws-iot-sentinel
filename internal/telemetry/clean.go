package telemetry

import (
	"math"

	"github.com/tidwall/geodesic"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

// Project uses the WGS84 geodesic distance and initial azimuth for an
// azimuthal equidistant projection. Azimuth is clockwise from north.
func Project(lat, lon float64, rules configs.CleanRules) (x, y float64) {
	var distance, azimuth float64
	geodesic.WGS84.Inverse(rules.OriginLat, rules.OriginLon, lat, lon, &distance, &azimuth, nil)
	east, north := math.Sincos(azimuth * math.Pi / 180)
	return distance * east, distance * north
}

func Normalize(p v1.Position, availableMS, previousMS int64, rules configs.CleanRules) v1.CleanPosition {
	x, y := Project(p.LatDeg, p.LonDeg, rules)
	row := v1.CleanPosition{
		PhoneID: p.PhoneID, MeasuredMS: p.MeasuredMS, AvailableMS: availableMS,
		LatDeg: p.LatDeg, LonDeg: p.LonDeg, AccuracyM: p.AccuracyM,
		XM: x, YM: y, QualityFlag: "OK",
	}
	if previousMS != 0 {
		gap := float64(p.MeasuredMS-previousMS) / 1000
		row.GapS = &gap
	}
	if p.AccuracyM > rules.MaxAccuracyM {
		row.QualityFlag = "LOW_ACCURACY"
	}
	return row
}
