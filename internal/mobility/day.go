// Package mobility derives visits and places from an ordered Clean history.
package mobility

import (
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type Day struct {
	Start, End time.Time
	CutoffMS   int64
}

// LocalDay closes at the first instant at or after 02:00 the following day.
// Walk the real clock so both a skipped hour and a repeated hour work.
func LocalDay(date string, loc *time.Location) (Day, error) {
	start, err := time.ParseInLocation(time.DateOnly, date, loc)
	if err != nil {
		return Day{}, err
	}
	end := start.AddDate(0, 0, 1)
	cutoff := end
	for cutoff.Hour() < 2 {
		cutoff = cutoff.Add(time.Minute)
	}
	return Day{start, end, cutoff.UnixMilli()}, nil
}

// IncludesHistory intentionally includes earlier days for replay up to this decision.
func (d Day) IncludesHistory(p v1.CleanPosition) bool {
	return p.MeasuredMS < d.End.UnixMilli() && p.AvailableMS <= d.CutoffMS
}

func calendarDate(t time.Time) int32 {
	y, m, d := t.Date()
	return int32(time.Date(y, m, d, 0, 0, 0, 0, time.UTC).Unix() / 86400)
}
