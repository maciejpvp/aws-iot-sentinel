package v1

// Visit and Place are the non-partition columns of features.visits and features.places.
type Visit struct {
	VisitID    string  `parquet:"visit_id" json:"visit_id"`
	PhoneID    string  `parquet:"phone_id" json:"phone_id"`
	StartMS    int64   `parquet:"start_ms" json:"start_ms"`
	EndMS      *int64  `parquet:"end_ms,optional" json:"end_ms"`
	PlaceID    *string `parquet:"place_id,optional" json:"place_id"`
	XM         float64 `parquet:"x_m" json:"x_m"`
	YM         float64 `parquet:"y_m" json:"y_m"`
	RadiusP90M float64 `parquet:"radius_p90_m" json:"radius_p90_m"`
	Coverage   float64 `parquet:"coverage" json:"coverage"`
	IsOpen     bool    `parquet:"is_open" json:"is_open"`
}

type Place struct {
	PhoneID     string  `parquet:"phone_id" json:"phone_id"`
	PlaceID     string  `parquet:"place_id" json:"place_id"`
	AsOfDate    int32   `parquet:"as_of_date,date"` // local calendar date as days since 1970-01-01
	XM          float64 `parquet:"x_m" json:"x_m"`
	YM          float64 `parquet:"y_m" json:"y_m"`
	RadiusP90M  float64 `parquet:"radius_p90_m" json:"radius_p90_m"`
	FirstSeenMS int64   `parquet:"first_seen_ms" json:"first_seen_ms"`
	LastSeenMS  int64   `parquet:"last_seen_ms" json:"last_seen_ms"`
	VisitDays   int64   `parquet:"visit_days" json:"visit_days"`
	DwellS      float64 `parquet:"dwell_s" json:"dwell_s"`
}

// Confirmation stores observed time separately from the time the decision was possible.
type Confirmation struct {
	VisitID     string `parquet:"visit_id"`
	DecisionMS  *int64 `parquet:"decision_ms,optional"`
	ConfirmedMS *int64 `parquet:"confirmed_ms,optional"`
	LowerMS     *int64 `parquet:"lower_ms,optional"`
	UpperMS     *int64 `parquet:"upper_ms,optional"`
}
