package jobs

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"

	sql "github.com/maciejpvp/aws-iot-sentinel/analytics/sql"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type ReleaseIDs struct {
	Run     string `json:"run_id"`
	Release string `json:"release_id"`
	Attempt string `json:"attempt_id"`
}

func Identify(r v1.CleanRequest) ReleaseIDs {
	return ReleaseIDs{r.RunID, r.ReleaseID, r.AttemptID}
}

type Statement struct{ Database, Query string }
type Plan struct {
	v1.WorkflowInput
	IDs                          ReleaseIDs
	Clean, Date, Prefix, Release string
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
	p.SQL = append(p.SQL, Statement{db, "CREATE DATABASE " + schema})
	add := func(q string) { p.SQL = append(p.SQL, Statement{schema, q}) }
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
	p.SQL = append(p.SQL, Statement{db, "DROP DATABASE " + schema + " CASCADE"})
	return p, nil
}
