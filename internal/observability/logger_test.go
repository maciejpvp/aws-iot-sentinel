package observability

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

func TestReleaseLogs(t *testing.T) {
	in, err := os.OpenRoot("../../testdata")
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	out, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	job := jobs.CleanJob{Input: adapters.Files{Root: in}, Output: adapters.Files{Root: out}, Rules: configs.Baseline(), Shards: 1}
	m, err := job.Run(t.Context(), "control/r01/duplicate-job.json")
	if err != nil {
		t.Fatal(err)
	}

	var logs bytes.Buffer
	clean := Start(&logs, "clean")
	clean.SetIDs(jobs.Identify(m.CleanRequest))
	m.AttemptID = "physical"
	clean.Counts(m)
	clean.Finish(nil)
	export := Start(&logs, "export")
	export.start = time.Date(2026, 1, 1, 7, 0, 10, 0, time.UTC)
	env := map[string]string{
		"RELEASE_IDS":       `{"run_id":"r01","release_id":"duplicate","attempt_id":"a01"}`,
		"BATCH_ENTERED":     "2026-01-01T07:00:08Z",
		"ANALYTICS_ENTERED": "2026-01-01T07:00:05.500Z",
	}
	if err := export.Batch(func(key string) string { return env[key] }); err != nil {
		t.Fatal(err)
	}
	export.Finish(errors.New("sensitive source data"))
	if strings.Contains(logs.String(), "sensitive") || strings.Contains(logs.String(), "phone_id") {
		t.Fatal("unsafe log")
	}
	dec := json.NewDecoder(&logs)
	for _, stage := range []string{"clean", "analytics", "export"} {
		var e map[string]any
		if err := dec.Decode(&e); err != nil || e["run_id"] != "r01" || e["release_id"] != "duplicate" || e["attempt_id"] != "a01" || e["stage"] != stage {
			t.Fatalf("correlation for %s: %v", stage, err)
		}
		switch stage {
		case "clean":
			if e["clean_attempt_id"] != "physical" || e["raw"] != 4.0 || e["clean"] != 3.0 || e["rejected"] != 0.0 || e["duplicates"] != 1.0 || e["result"] != "success" {
				t.Fatal("balance")
			}
		case "analytics":
			if e["duration_ms"] != 2500.0 || e["batch_wait_ms"] != nil {
				t.Fatal("analytics duration")
			}
		case "export":
			if e["batch_wait_ms"] != 2000.0 || e["result"] != "failed" || e["error_code"] != "IO_ERROR" {
				t.Fatal("export wait or failure")
			}
		}
	}
}

func TestActivationLog(t *testing.T) {
	for _, changed := range []bool{true, false} {
		var buf bytes.Buffer
		logger := Start(&buf, "activate")
		logger.SetPublished(changed)
		logger.Finish(nil)
		if strings.Contains(buf.String(), `"published":true`) != changed {
			t.Fatal("unexpected publication signal")
		}
	}
}
