package jobs_test

import (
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
	if err != nil || len(p.SQL) != 31 || p.Date != "2026-03-02" || !strings.Contains(p.SQL[5].Query, "lake.positions WHERE run_id='r01' AND release_id='duplicate'") || !strings.Contains(p.SQL[30].Query, "CASCADE") {
		t.Fatal(p.Date, len(p.SQL), err)
	}
	if p.IDs != (jobs.ReleaseIDs{Run: "r01", Release: "duplicate", Attempt: "a01"}) {
		t.Fatal(p.IDs)
	}
	if _, err = jobs.PlanRelease(t.Context(), src, input, "bucket", "lake", "bad'"); err == nil {
		t.Fatal("untrusted schema")
	}
}
