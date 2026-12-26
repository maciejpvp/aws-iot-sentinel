package v1

import (
	_ "embed"
	"encoding/json"
)

//go:embed tables.json
var catalog []byte

type Column struct{ Name, Type string }

func Columns() (map[string][]Column, error) {
	var spec struct {
		Tables map[string]struct{ Columns []Column }
	}
	if err := json.Unmarshal(catalog, &spec); err != nil {
		return nil, err
	}
	out := map[string][]Column{}
	for k, v := range spec.Tables {
		out[k] = v.Columns
	}
	return out, nil
}

type FreezeWindow struct {
	Cutoff string `json:"cutoff"`
	From   string `json:"from_local_date,omitempty"`
	Until  string `json:"until_local_date,omitempty"`
}

type WorkflowInput struct {
	Freeze   *FreezeWindow `json:"freeze,omitempty"`
	Job      string        `json:"job"`
	Activate bool          `json:"activate"`
	Expected string        `json:"expected"`
}
type Active struct {
	Prefix  string `json:"prefix"`
	Cutoff  int64  `json:"as_of_ms"`
	Version int    `json:"schema_version"`
}
