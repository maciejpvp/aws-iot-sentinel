// Package observability limits release logs to operational fields.
package observability

import (
	"encoding/json"
	"io"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

// Logger records one stage of one release attempt.
type Logger struct {
	out   io.Writer
	start time.Time
	event event
}

type event struct {
	jobs.ReleaseIDs
	*balance
	*features
	CleanAttempt string `json:"clean_attempt_id,omitempty"`
	Stage        string `json:"stage"`
	Result       string `json:"result"`
	ErrorCode    string `json:"error_code,omitempty"`
	Duration     int64  `json:"duration_ms"`
	Wait         *int64 `json:"batch_wait_ms,omitempty"`
	Published    bool   `json:"published,omitempty"`
}

type balance struct {
	Raw         int64 `json:"raw"`
	Clean       int64 `json:"clean"`
	Rejected    int64 `json:"rejected"`
	Duplicates  int64 `json:"duplicates"`
	LowAccuracy int64 `json:"low_accuracy"`
}

type features struct {
	Visits     int `json:"visits"`
	Trips      int `json:"trips"`
	Routes     int `json:"routes"`
	Encounters int `json:"encounters"`
}

func Start(out io.Writer, stage string) *Logger {
	return &Logger{out: out, event: event{Stage: stage}, start: time.Now()}
}

func (l *Logger) SetIDs(ids jobs.ReleaseIDs) { l.event.ReleaseIDs = ids }

func (l *Logger) SetPublished(changed bool) { l.event.Published = changed }

// Batch reads optional Step Functions overrides. Direct CLI runs have none.
func (l *Logger) Batch(getenv func(string) string) error {
	if ids := getenv("RELEASE_IDS"); ids != "" {
		if err := json.Unmarshal([]byte(ids), &l.event.ReleaseIDs); err != nil {
			return err
		}
	}
	entered, err := time.Parse(time.RFC3339Nano, getenv("BATCH_ENTERED"))
	if err != nil {
		return nil
	}
	wait := max(0, l.start.Sub(entered).Milliseconds())
	l.event.Wait = &wait
	if sql, err := time.Parse(time.RFC3339Nano, getenv("ANALYTICS_ENTERED")); err == nil && !sql.After(entered) {
		// Export starts after the temporary database has been dropped.
		analytics := event{Stage: "analytics", ReleaseIDs: l.event.ReleaseIDs}
		analytics.write(l.out, entered.Sub(sql), nil)
	}
	return nil
}

func (l *Logger) Counts(m v1.CleanManifest) {
	if l.event.Attempt == "" {
		l.SetIDs(jobs.Identify(m.CleanRequest))
	} else if l.event.Attempt != m.AttemptID {
		l.event.CleanAttempt = m.AttemptID
	}
	l.event.balance = &balance{m.RawRows, m.CleanRows, m.Rejected, m.Duplicates, m.LowAccuracy}
}

func (l *Logger) Features(r jobs.FeatureReport) {
	l.event.features = &features{r.Visits, r.Trips, r.Routes, r.Encounters}
}

func (l *Logger) Finish(err error) {
	l.event.write(l.out, time.Since(l.start), err)
}

func (e event) write(w io.Writer, duration time.Duration, err error) {
	e.Duration = duration.Milliseconds()
	e.Result = "success"
	if err != nil {
		e.Result = "failed"
		_, e.ErrorCode = jobs.Classify(err)
		e.Published = false
	}
	_ = json.NewEncoder(w).Encode(e)
}
