package v1

// Visit and Place are the non-partition columns of features.visits and features.places.
type Visit struct {
	VisitID    string  `parquet:"visit_id"`
	PhoneID    string  `parquet:"phone_id"`
	StartMS    int64   `parquet:"start_ms"`
	EndMS      *int64  `parquet:"end_ms,optional"`
	PlaceID    *string `parquet:"place_id,optional"`
	XM         float64 `parquet:"x_m"`
	YM         float64 `parquet:"y_m"`
	RadiusP90M float64 `parquet:"radius_p90_m"`
	Coverage   float64 `parquet:"coverage"`
	IsOpen     bool    `parquet:"is_open"`
}

type Place struct {
	PhoneID     string  `parquet:"phone_id"`
	PlaceID     string  `parquet:"place_id"`
	AsOfDate    int32   `parquet:"as_of_date,date"` // local calendar date as days since 1970-01-01
	XM          float64 `parquet:"x_m"`
	YM          float64 `parquet:"y_m"`
	RadiusP90M  float64 `parquet:"radius_p90_m"`
	FirstSeenMS int64   `parquet:"first_seen_ms"`
	LastSeenMS  int64   `parquet:"last_seen_ms"`
	VisitDays   int64   `parquet:"visit_days"`
	DwellS      float64 `parquet:"dwell_s"`
}
