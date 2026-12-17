package jobs

import (
	"bytes"
	"context"
	"fmt"
	"time"

	"github.com/parquet-go/parquet-go"
	"github.com/parquet-go/parquet-go/compress/zstd"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/mobility"
)

type FeaturesJob struct {
	Input  Source
	Output Destination
	Rules  configs.MobilityRules
}

// Confirmation stores observed time separately from the time the decision was possible.
type Confirmation struct {
	VisitID     string `parquet:"visit_id"`
	DecisionMS  *int64 `parquet:"decision_ms,optional"`
	ConfirmedMS *int64 `parquet:"confirmed_ms,optional"`
	LowerMS     *int64 `parquet:"lower_ms,optional"`
	UpperMS     *int64 `parquet:"upper_ms,optional"`
}

type FeatureReport struct {
	Visits, Trips, Routes, Encounters int
}

func (j FeaturesJob) Run(ctx context.Context, key, date, prefix string) (FeatureReport, error) {
	var empty FeatureReport
	if !v1.ValidObjectKey(prefix) || !(j.Rules.RouteStepM > 0) || j.Rules.MaxInterpolationMS <= 0 {
		return empty, ErrInvalid
	}
	tracks := make(mobility.Traces)
	detector := VisitJob{Input: j.Input, Rules: j.Rules, Observe: func(row v1.CleanPosition) error {
		tracks[row.PhoneID] = append(tracks[row.PhoneID], row)
		return nil
	}}
	snapshot, err := detector.Run(ctx, key, date)
	if err != nil {
		return empty, err
	}
	loc, err := time.LoadLocation(j.Rules.Timezone)
	if err != nil {
		return empty, err
	}
	day, err := mobility.LocalDay(date, loc)
	if err != nil {
		return empty, err
	}
	trips, routes := mobility.Trips(snapshot, tracks, day, j.Rules)
	if err := ctx.Err(); err != nil {
		return empty, err
	}
	encounters := mobility.Encounters(snapshot, tracks, j.Rules)
	confirmations := decisions(snapshot, tracks)
	if err := writeRows(ctx, j.Output, prefix+"/visits", snapshot.Visits); err != nil {
		return empty, err
	}
	if err := writeRows(ctx, j.Output, prefix+"/places", snapshot.Places); err != nil {
		return empty, err
	}
	if err := writeRows(ctx, j.Output, prefix+"/trips", trips); err != nil {
		return empty, err
	}
	if err := writeRows(ctx, j.Output, prefix+"/routes", routes); err != nil {
		return empty, err
	}
	if err := writeRows(ctx, j.Output, prefix+"/encounters", encounters); err != nil {
		return empty, err
	}
	if err := writeRows(ctx, j.Output, prefix+"/confirmations", confirmations); err != nil {
		return empty, err
	}
	report := FeatureReport{len(snapshot.Visits), len(trips), len(routes), len(encounters)}
	return report, createJSON(ctx, j.Output, prefix+"/manifest.json", report)
}

func writeRows[T any](ctx context.Context, dst Destination, key string, rows []T) error {
	var buf bytes.Buffer
	if err := parquet.Write(&buf, rows, parquet.Compression(&zstd.Codec{})); err != nil {
		return fmt.Errorf("encode features: %w", err)
	}
	return dst.Create(ctx, key+"/part.parquet", bytes.NewReader(buf.Bytes()))
}

func decisions(s mobility.Snapshot, tracks mobility.Traces) []Confirmation {
	phones := make(map[string]string)
	for _, v := range s.Visits {
		phones[v.VisitID] = v.PhoneID
	}
	var out []Confirmation
	var phone string
	var i int
	var known int64
	for _, e := range s.Exits {
		if id := phones[e.VisitID]; phone != id {
			phone = id
			i = 0
			known = 0
		}
		row := Confirmation{VisitID: e.VisitID, ConfirmedMS: e.ConfirmedMS, LowerMS: e.LowerMS, UpperMS: e.UpperMS}
		if e.ConfirmedMS != nil {
			// Freeze only the prefix known through this exit. A late prefix delays the
			// decision instead of allowing an observation from the future to leak in.
			trace := tracks[phone]
			for i < len(trace) && trace[i].MeasuredMS <= *e.ConfirmedMS {
				known = max(known, trace[i].AvailableMS)
				i++
			}
			row.DecisionMS = new(max(known, *e.ConfirmedMS))
		}
		out = append(out, row)
	}
	return out
}
