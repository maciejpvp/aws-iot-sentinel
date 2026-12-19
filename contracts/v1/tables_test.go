package v1

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/parquet-go/parquet-go"
)

type column struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Nullable *bool  `json:"nullable"`
	Unit     string `json:"unit"`
}

type table struct {
	Key        []string `json:"key"`
	Partitions []string `json:"partitions"`
	Columns    []column `json:"columns"`
}

func TestTableContracts(t *testing.T) {
	var spec struct {
		Version       int              `json:"schema_version"`
		PartitionType string           `json:"partition_type"`
		Tables        map[string]table `json:"tables"`
	}
	if err := json.Unmarshal(readFile(t, "tables.json"), &spec, json.RejectUnknownMembers(true)); err != nil {
		t.Fatal(err)
	}
	var examples map[string]map[string]jsontext.Value
	if err := json.Unmarshal(readFile(t, "../../testdata/tables.json"), &examples); err != nil {
		t.Fatal(err)
	}
	if spec.Version != 1 || spec.PartitionType != "string" || len(spec.Tables) != 19 || len(examples) != len(spec.Tables) {
		t.Fatal("expected v1 catalog and an example per table")
	}
	for name, schema := range spec.Tables {
		t.Run(name, func(t *testing.T) {
			partitions := []string{"run_id", "release_id"}
			switch name {
			case "raw.positions":
				partitions = []string{"ingest_date"}
			case "clean.positions":
				partitions = append(partitions, "event_date")
			}
			if !slices.Equal(schema.Partitions, partitions) {
				t.Error("unexpected partition keys")
			}

			row := examples[name]
			if len(schema.Key) == 0 || len(schema.Columns) != len(row) {
				t.Fatal("missing key or mismatched example")
			}
			columns := make(map[string]column)
			for _, c := range schema.Columns {
				_, duplicate := columns[c.Name]
				if c.Name == "" || duplicate || c.Nullable == nil || slices.Contains(partitions, c.Name) {
					t.Fatalf("invalid column %q", c.Name)
				}
				columns[c.Name] = c
				if strings.HasSuffix(c.Name, "_ms") && (c.Type != "bigint" || c.Unit != "unix_ms") {
					t.Errorf("%s must use Unix milliseconds stored as bigint", c.Name)
				}
				if !matchesType(c, row[c.Name]) {
					t.Errorf("example does not match %s (%s)", c.Name, c.Type)
				}
			}
			for i, k := range schema.Key {
				if c, ok := columns[k]; !ok || *c.Nullable || slices.Contains(schema.Key[:i], k) {
					t.Errorf("invalid key column %s", k)
				}
			}
		})
	}

	raw := spec.Tables["raw.positions"]
	clean := spec.Tables["clean.positions"]
	if len(raw.Columns) != 5 || len(clean.Columns) < 5 ||
		!slices.Equal(raw.Key, []string{"phone_id", "measured_ms"}) || !slices.Equal(raw.Key, clean.Key) {
		t.Fatal("unexpected telemetry schema")
	}
	if !reflect.DeepEqual(raw.Columns, clean.Columns[:5]) {
		t.Fatal("Raw and Clean disagree on telemetry fields")
	}
	for _, c := range raw.Columns {
		if c.Nullable == nil || *c.Nullable {
			t.Fatal("all telemetry fields are required")
		}
	}
	data, err := json.Marshal(examples["raw.positions"])
	if err != nil {
		t.Fatal(err)
	}
	if _, err := DecodePosition(data); err != nil {
		t.Fatal(err)
	}
}

func matchesType(c column, value jsontext.Value) bool {
	var dest any
	switch c.Type {
	case "string", "date":
		dest = new(string)
	case "bigint":
		dest = new(int64)
	case "int":
		dest = new(int32)
	case "boolean":
		dest = new(bool)
	case "double":
		dest = new(float64)
	default:
		return false
	}
	if string(value) == "null" {
		return *c.Nullable
	}
	if json.Unmarshal(value, dest) != nil {
		return false
	}
	if c.Type == "date" {
		_, err := time.Parse(time.DateOnly, *dest.(*string))
		return err == nil
	}
	return true
}

func TestFeatureParquetSchemas(t *testing.T) {
	var spec struct {
		Tables map[string]table `json:"tables"`
	}
	if err := json.Unmarshal(readFile(t, "tables.json"), &spec); err != nil {
		t.Fatal(err)
	}
	types := map[string]string{"bigint": "INT(64,true)", "string": "STRING", "double": "DOUBLE", "boolean": "BOOLEAN", "date": "DATE"}
	for name, row := range map[string]any{"features.confirmations": Confirmation{}, "features.visits": Visit{}, "features.places": Place{}, "features.trips": Trip{}, "features.routes": Route{}, "features.encounters": Encounter{}} {
		columns := spec.Tables[name].Columns
		fields := parquet.SchemaOf(row).Fields()
		if len(columns) != len(fields) {
			t.Fatalf("%s: wrong column count", name)
		}
		for i, c := range columns {
			f := fields[i]
			if f.Name() != c.Name || c.Nullable == nil || f.Optional() != *c.Nullable || f.Type().String() != types[c.Type] {
				t.Errorf("%s: unexpected Parquet column %s (%s)", name, f.Name(), f.Type())
			}
		}
	}
}
