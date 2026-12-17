package main

import (
	"encoding/json/v2"
	"os"
	"path/filepath"
	"testing"

	"github.com/parquet-go/parquet-go"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

func TestVerify(t *testing.T) {
	t.Chdir("../..")
	dir := t.TempDir()
	input, err := os.OpenRoot("testdata")
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	local := filepath.Join(dir, "local")
	if err := os.Mkdir(local, 0700); err != nil {
		t.Fatal(err)
	}
	output, err := os.OpenRoot(local)
	if err != nil {
		t.Fatal(err)
	}
	defer output.Close()
	job := jobs.CleanJob{Input: adapters.Files{Root: input}, Output: adapters.Files{Root: output}, Rules: configs.Baseline(), Shards: 1}
	manifest, err := job.Run(t.Context(), "control/r01/duplicate-job.json")
	if err != nil {
		t.Fatal(err)
	}
	key := manifest.Partitions[0].Key
	write := func(name string, b []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for name, path := range map[string]string{"clean.json": manifest.ManifestKey(), "remote.parquet": key} {
		b, err := output.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		write(name, b)
	}
	rows, err := parquet.ReadFile[v1.CleanPosition](filepath.Join(local, key))
	if err != nil {
		t.Fatal(err)
	}
	// Athena returns a header, text for each value and an empty cell for SQL NULL.
	type cell map[string]string
	type row map[string][]cell
	data := []row{{"Data": {}}}
	for _, r := range rows {
		var cells []cell
		for _, v := range []any{r.PhoneID, r.MeasuredMS, r.LatDeg, r.LonDeg, r.AccuracyM, r.AvailableMS, r.XM, r.YM, r.GapS, r.QualityFlag} {
			b, err := json.Marshal(v)
			if err != nil {
				t.Fatal(err)
			}
			c := cell{}
			if s, ok := v.(string); ok {
				c["VarCharValue"] = s
			} else if string(b) != "null" {
				c["VarCharValue"] = string(b)
			}
			cells = append(cells, c)
		}
		data = append(data, row{"Data": cells})
	}
	query := func() {
		b, err := json.Marshal(map[string]any{"ResultSet": map[string]any{"Rows": data}})
		if err != nil {
			t.Fatal(err)
		}
		write("query.json", b)
	}
	query()
	if err := verify(dir); err != nil {
		t.Fatal(err)
	}
	data[1]["Data"][8]["VarCharValue"] = "0"
	query()
	if verify(dir) == nil {
		t.Fatal("treated NULL as zero")
	}
	delete(data[1]["Data"][8], "VarCharValue")
	data[2]["Data"][6]["VarCharValue"] = "NaN"
	query()
	if verify(dir) == nil {
		t.Fatal("accepted NaN")
	}
	write("remote.parquet", []byte("truncated"))
	if err := verify(dir); err == nil || err.Error() != "wrong Parquet digest" {
		t.Fatal("missed corrupt Parquet")
	}
}
