package configs

// MobilityRules shares the version, clock and GPS quality threshold with Clean.
type MobilityRules struct {
	CleanRules
	MaxGapMS, MinStopMS, ConfirmExitMS        int64
	StopRadiusM, PlaceRadiusM                 float64
	MinPlaceDays                              int64
	RouteRadiusM, RouteStepM, MinTripCoverage float64
	PairRadiusM, MaxAngleDeg, MaxSpeedDelta   float64
	MaxInterpolationMS                        int64
}

func BaselineMobility() MobilityRules {
	return MobilityRules{
		CleanRules: Baseline(),
		MaxGapMS:   180_000, MinStopMS: 300_000, ConfirmExitMS: 300_000,
		StopRadiusM: 35, PlaceRadiusM: 50, MinPlaceDays: 3,
		RouteRadiusM: 100, RouteStepM: 50, MinTripCoverage: 0.8,
		PairRadiusM: 35, MaxAngleDeg: 35, MaxSpeedDelta: 1.2, MaxInterpolationMS: 45000,
	}
}
