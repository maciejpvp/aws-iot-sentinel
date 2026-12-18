package v1

type Trip struct {
	TripID      string  `parquet:"trip_id" json:"trip_id"`
	PhoneID     string  `parquet:"phone_id" json:"phone_id"`
	FromVisitID string  `parquet:"from_visit_id" json:"from_visit_id"`
	ToVisitID   string  `parquet:"to_visit_id" json:"to_visit_id"`
	StartMS     int64   `parquet:"start_ms" json:"start_ms"`
	EndMS       int64   `parquet:"end_ms" json:"end_ms"`
	DistanceM   float64 `parquet:"distance_m" json:"distance_m"`
	Coverage    float64 `parquet:"coverage" json:"coverage"`
	RouteID     *string `parquet:"route_id,optional" json:"route_id"`
}

type Route struct {
	PhoneID              string  `parquet:"phone_id" json:"phone_id"`
	RouteID              string  `parquet:"route_id" json:"route_id"`
	AsOfDate             int32   `parquet:"as_of_date,date"`
	FromPlaceID          string  `parquet:"from_place_id" json:"from_place_id"`
	ToPlaceID            string  `parquet:"to_place_id" json:"to_place_id"`
	RepresentativeTripID string  `parquet:"representative_trip_id" json:"representative_trip_id"`
	TripCount            int64   `parquet:"trip_count" json:"trip_count"`
	DistinctDays         int64   `parquet:"distinct_days" json:"distinct_days"`
	DurationP50S         float64 `parquet:"duration_p50_s" json:"duration_p50_s"`
}

type Encounter struct {
	EncounterID     string  `parquet:"encounter_id" json:"encounter_id"`
	PhoneA          string  `parquet:"phone_a" json:"phone_a"`
	PhoneB          string  `parquet:"phone_b" json:"phone_b"`
	StartMS         int64   `parquet:"start_ms" json:"start_ms"`
	EndMS           int64   `parquet:"end_ms" json:"end_ms"`
	Kind            string  `parquet:"kind" json:"kind"`
	MedianDistanceM float64 `parquet:"median_distance_m" json:"median_distance_m"`
	CrowdP50        float64 `parquet:"crowd_p50" json:"crowd_p50"`
	Coverage        float64 `parquet:"coverage" json:"coverage"`
}
