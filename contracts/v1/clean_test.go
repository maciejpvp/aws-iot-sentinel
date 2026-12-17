package v1

import (
	"encoding/json/v2"
	"testing"
)

func TestCleanRequest(t *testing.T) {
	input := readFile(t, "../../testdata/control/r01/duplicate-job.json")
	request, err := DecodeCleanRequest(input)
	if err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*CleanRequest){
		"version":       func(r *CleanRequest) { r.SchemaVersion = 2 },
		"missing rules": func(r *CleanRequest) { r.RulesVersion = "" },
		"wrong run":     func(r *CleanRequest) { r.RunID = "other" },
		"traversal":     func(r *CleanRequest) { r.InputManifest = "control/r01/../input.json" },
		"release":       func(r *CleanRequest) { r.ReleaseID = ".." },
		"attempt":       func(r *CleanRequest) { r.AttemptID = "a/b" },
		"empty window":  func(r *CleanRequest) { r.UntilLocalDate = r.FromLocalDate },
		"invalid date":  func(r *CleanRequest) { r.FromLocalDate = "2026-02-29" },
	} {
		t.Run(name, func(t *testing.T) {
			r := request
			change(&r)
			data, err := json.Marshal(r)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := DecodeCleanRequest(data); err == nil {
				t.Fatal("invalid request accepted")
			}
		})
	}
}
