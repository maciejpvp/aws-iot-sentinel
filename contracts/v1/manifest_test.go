package v1

import (
	"encoding/json/v2"
	"os"
	"reflect"
	"strings"
	"testing"
)

func readFile(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestInputManifest(t *testing.T) {
	input := readFile(t, "../../testdata/control/r01/input.json")
	m, err := DecodeManifest(input)
	if err != nil {
		t.Fatal(err)
	}
	if m.RunID != "r01" || m.Source != "fixture" || len(m.Objects) != 1 || len(m.Expected) != 1 {
		t.Fatal("unexpected fixture manifest")
	}
	m.Source, m.Expected = "mqtt", nil
	data, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := DecodeManifest(data); err != nil || !reflect.DeepEqual(got, m) {
		t.Fatal("MQTT manifest round trip failed", err)
	}
}

func TestInvalidManifest(t *testing.T) {
	input := readFile(t, "../../testdata/control/r01/input.json")
	for _, field := range []string{`"unexpected":1`, `"schema_version":1`} {
		data := strings.Replace(string(input), "{", "{"+field+",", 1)
		if _, err := DecodeManifest([]byte(data)); err == nil {
			t.Fatal("accepted unknown or duplicate field")
		}
	}
	for name, change := range map[string]func(*InputManifest){
		"unknown version":  func(m *InputManifest) { m.SchemaVersion++ },
		"unsafe run":       func(m *InputManifest) { m.RunID = ".." },
		"unknown source":   func(m *InputManifest) { m.Source = "other" },
		"missing timezone": func(m *InputManifest) { m.Timezone = "" },
		"no objects":       func(m *InputManifest) { m.Objects = nil },
		"duplicate key":    func(m *InputManifest) { m.Objects = append(m.Objects, m.Objects[0]) },
		"absolute":         func(m *InputManifest) { m.Objects[0].Key = "/" + m.Objects[0].Key },
		"traversal":        func(m *InputManifest) { m.Objects[0].Key += "/../other" },
		"backslash":        func(m *InputManifest) { m.Objects[0].Key += `\..\other` },
		"wrong prefix":     func(m *InputManifest) { m.Objects[0].Key = "truth/data" },
		"invalid date":     func(m *InputManifest) { m.Objects[0].Key = "raw/positions/v1/ingest_date=2026-02-29/data" },
		"seconds":          func(m *InputManifest) { m.Objects[0].AvailableMS /= 1000 },
		"invalid digest":   func(m *InputManifest) { m.Objects[0].SHA256 = strings.Repeat("x", 64) },
		"short digest":     func(m *InputManifest) { m.Objects[0].SHA256 = "ff" },
		"duplicate phone":  func(m *InputManifest) { m.Expected = append(m.Expected, m.Expected[0]) },
		"invalid count":    func(m *InputManifest) { m.Expected[0].UniquePositions = -1 },
	} {
		t.Run(name, func(t *testing.T) {
			m, err := DecodeManifest(input)
			if err != nil {
				t.Fatal(err)
			}
			change(&m)
			data, err := json.Marshal(m)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := DecodeManifest(data); err == nil {
				t.Fatal("accepted invalid manifest")
			}
		})
	}
}
