package jobs_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

func TestWorkflow(t *testing.T) {
	root, err := os.OpenRoot("../../testdata")
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	src := adapters.Files{Root: root}
	input := v1.WorkflowInput{Job: "control/r01/duplicate-job.json"}
	id := strings.Repeat("a", 32)
	p, err := jobs.PlanRelease(t.Context(), src, input, "bucket", "lake", id)
	if err != nil || len(p.SQL) != 29 || p.Date != "2026-03-02" || !strings.Contains(p.SQL[4].Query, "lake.positions WHERE run_id='r01' AND release_id='duplicate'") {
		t.Fatal(p.Date, len(p.SQL), err)
	}
	schema := "lake_" + id
	if p.Create.Query != "CREATE DATABASE "+schema || p.Drop.Query != "DROP DATABASE "+schema+" CASCADE" || p.Create.Database != "lake" || p.Drop.Database != "lake" {
		t.Fatal("wrong temporary schema")
	}
	seen := map[string]bool{}
	for _, stmt := range append(p.SQL, p.Create, p.Drop) {
		if !strings.HasPrefix(stmt.Token, id+"-") || seen[stmt.Token] {
			t.Fatal("invalid Athena token")
		}
		seen[stmt.Token] = true
	}
	if p.IDs != (jobs.ReleaseIDs{Run: "r01", Release: "duplicate", Attempt: "a01"}) {
		t.Fatal(p.IDs)
	}
	if _, err = jobs.PlanRelease(t.Context(), src, input, "bucket", "lake", "bad'"); err == nil {
		t.Fatal("untrusted schema")
	}
}

func TestClassify(t *testing.T) {
	if class, code := jobs.Classify(nil); class != jobs.NoError || code != "" {
		t.Fatal(class, code)
	}
	for _, tc := range []struct {
		cause error
		class jobs.ErrorClass
		code  string
	}{
		{jobs.ErrInvalid, jobs.InvalidData, "INVALID"},
		{jobs.ErrIncomplete, jobs.InvalidData, "INCOMPLETE"},
		{jobs.ErrConflict, jobs.Conflict, "CONFLICT"},
		{context.Canceled, jobs.Interrupted, "context canceled"},
		{context.DeadlineExceeded, jobs.Interrupted, "context deadline exceeded"},
		{errors.New("private"), jobs.OtherFailure, "IO_ERROR"},
	} {
		class, code := jobs.Classify(fmt.Errorf("private: %w", tc.cause))
		if class != tc.class || code != tc.code {
			t.Fatal(class, code)
		}
	}
}
