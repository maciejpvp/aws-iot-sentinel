package v1

type Trip struct {
	TripID      string  `parquet:"trip_id"`
	PhoneID     string  `parquet:"phone_id"`
	FromVisitID string  `parquet:"from_visit_id"`
	ToVisitID   string  `parquet:"to_visit_id"`
	StartMS     int64   `parquet:"start_ms"`
	EndMS       int64   `parquet:"end_ms"`
	DistanceM   float64 `parquet:"distance_m"`
	Coverage    float64 `parquet:"coverage"`
	RouteID     *string `parquet:"route_id,optional"`
}

type Route struct {
	PhoneID              string  `parquet:"phone_id"`
	RouteID              string  `parquet:"route_id"`
	AsOfDate             int32   `parquet:"as_of_date,date"`
	FromPlaceID          string  `parquet:"from_place_id"`
	ToPlaceID            string  `parquet:"to_place_id"`
	RepresentativeTripID string  `parquet:"representative_trip_id"`
	TripCount            int64   `parquet:"trip_count"`
	DistinctDays         int64   `parquet:"distinct_days"`
	DurationP50S         float64 `parquet:"duration_p50_s"`
}

type Encounter struct {
	EncounterID     string  `parquet:"encounter_id"`
	PhoneA          string  `parquet:"phone_a"`
	PhoneB          string  `parquet:"phone_b"`
	StartMS         int64   `parquet:"start_ms"`
	EndMS           int64   `parquet:"end_ms"`
	Kind            string  `parquet:"kind"`
	MedianDistanceM float64 `parquet:"median_distance_m"`
	CrowdP50        float64 `parquet:"crowd_p50"`
	Coverage        float64 `parquet:"coverage"`
}
