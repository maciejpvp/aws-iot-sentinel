// Package configs holds versioned processing parameters shared by all entry points.
package configs

type CleanRules struct {
	Version, Timezone                  string
	OriginLat, OriginLon, MaxAccuracyM float64
}

func Baseline() CleanRules {
	return CleanRules{Version: "baseline-01", Timezone: "America/New_York", OriginLat: 40.75, OriginLon: -73.99, MaxAccuracyM: 30}
}
