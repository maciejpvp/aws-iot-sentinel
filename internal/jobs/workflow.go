package jobs

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	sql "github.com/maciejpvp/aws-iot-sentinel/analytics/sql"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

var (
	ErrInvalid    = errors.New("INVALID")
	ErrIncomplete = errors.New("INCOMPLETE")
	ErrConflict   = errors.New("CONFLICT")
)

type ErrorClass uint8

const (
	NoError ErrorClass = iota
	InvalidData
	Conflict
	Interrupted
	OtherFailure
)

// Classify returns the job error class and a safe diagnostic code.
// An unknown cause does not imply that retrying the operation is safe.
func Classify(err error) (ErrorClass, string) {
	switch {
	case err == nil:
		return NoError, ""
	case errors.Is(err, ErrInvalid):
		return InvalidData, ErrInvalid.Error()
	case errors.Is(err, ErrIncomplete):
		return InvalidData, ErrIncomplete.Error()
	case errors.Is(err, ErrConflict):
		return Conflict, ErrConflict.Error()
	case errors.Is(err, context.Canceled):
		return Interrupted, context.Canceled.Error()
	case errors.Is(err, context.DeadlineExceeded):
		return Interrupted, context.DeadlineExceeded.Error()
	default:
		return OtherFailure, "IO_ERROR"
	}
}

type ReleaseIDs struct {
	Run     string `json:"run_id"`
	Release string `json:"release_id"`
	Attempt string `json:"attempt_id"`
}

func Identify(r v1.CleanRequest) ReleaseIDs {
	return ReleaseIDs{r.RunID, r.ReleaseID, r.AttemptID}
}

type Statement struct{ Database, Query, Token string }
type Plan struct {
	Skip bool
	v1.WorkflowInput
	IDs                          ReleaseIDs
	Clean, Date, Prefix, Release string
	Create, Drop                 Statement
	SQL                          []Statement
}

// PlanRelease accepts a frozen request key. Only trusted templates can reach Athena.
func PlanRelease(ctx context.Context, src Source, input v1.WorkflowInput, bucket, db, id string) (Plan, error) {
	var p Plan
	if len(input.Job) > 1024 || len(input.Expected) > 1024 || !strings.HasPrefix(input.Job, "control/") || !v1.ValidObjectKey(input.Job) || !regexp.MustCompile("^[a-f0-9]{32}$").MatchString(id) {
		return p, ErrInvalid
	}
	b, err := readControl(ctx, src, input.Job)
	if err != nil {
		return p, err
	}
	r, err := v1.DecodeCleanRequest(b)
	valid := regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")
	if err != nil || !valid.MatchString(r.RunID) || !valid.MatchString(r.ReleaseID) || !valid.MatchString(r.AttemptID) {
		return p, ErrInvalid
	}
	end, _ := time.Parse(time.DateOnly, r.UntilLocalDate)
	p = Plan{IDs: Identify(r), WorkflowInput: input, Clean: r.ManifestKey(), Date: end.AddDate(0, 0, -1).Format(time.DateOnly), Prefix: "work/" + id}
	p.Release = p.Prefix + "/published/" + r.RunID + "/" + r.ReleaseID + "/"
	schema := db + "_" + id
	p.Create = Statement{db, "CREATE DATABASE " + schema, id + "-create"}
	add := func(q string) { p.SQL = append(p.SQL, Statement{schema, q, fmt.Sprintf("%s-%d", id, len(p.SQL))}) }
	columns, err := v1.Columns()
	if err != nil {
		return p, err
	}
	base := "s3://" + bucket + "/" + p.Prefix + "/"
	for _, name := range []string{"visits", "trips", "encounters", "confirmations"} {
		var cols []string
		for _, c := range columns["features."+name] {
			cols = append(cols, c.Name+" "+c.Type)
		}
		add(fmt.Sprintf("CREATE EXTERNAL TABLE %s (%s) STORED AS PARQUET LOCATION '%sfeatures/%s/'", name, strings.Join(cols, ","), base, name))
	}
	for _, name := range sql.Order() {
		data, err := sql.Select(name)
		if err != nil {
			return p, err
		}
		query := string(data)
		if name == "minutes" {
			source := fmt.Sprintf("(SELECT * FROM %s.positions WHERE run_id='%s' AND release_id='%s')", db, r.RunID, r.ReleaseID)
			if strings.Count(query, "FROM positions") != 1 {
				return p, ErrInvalid
			}
			query = strings.Replace(query, "FROM positions", "FROM "+source, 1)
		}
		add("CREATE TABLE " + name + " WITH (format='PARQUET') AS " + query)
		switch name {
		case "minutes", "stays", "pair_day":
			continue
		}
		add(fmt.Sprintf("UNLOAD (SELECT * FROM %s) TO '%ssql/%s/' WITH (format='JSON')", name, base, name))
	}
	p.Drop = Statement{db, "DROP DATABASE " + schema + " CASCADE", id + "-drop"}
	return p, nil
}
