// Command aws compares a real dev run with the local Clean job. It makes no network calls.
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json/v2"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strconv"

	"github.com/parquet-go/parquet-go"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type result struct {
	ResultSet struct {
		Rows []struct {
			Data []struct{ VarCharValue *string }
		}
	}
}

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "expected a private dev results directory")
		os.Exit(2)
	}
	if err := verify(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func verify(dir string) error {
	var report v1.CleanManifest
	data, err := os.ReadFile(filepath.Join(dir, "clean.json"))
	if err != nil || json.Unmarshal(data, &report, json.RejectUnknownMembers(true)) != nil ||
		report.SchemaVersion != 1 || report.RunID != "r01" || report.ReleaseID != "duplicate" || report.AttemptID != "a01" ||
		report.RawRows != 4 || report.Duplicates != 1 || report.CleanRows != 3 || report.LowAccuracy != 0 || len(report.Partitions) != 1 {
		return errors.New("invalid remote Clean report")
	}
	p := report.Partitions[0]
	if p.EventDate != "2026-03-02" || p.Key != report.PartitionKey(p.EventDate) || p.Rows != 3 {
		return errors.New("incorrect remote partition")
	}
	raw, err := os.ReadFile("testdata/control/r01/duplicate.json")
	if err != nil || report.InputSHA256 != fmt.Sprintf("%x", sha256.Sum256(raw)) {
		return errors.New("wrong input manifest digest")
	}
	remote, err := os.ReadFile(filepath.Join(dir, "remote.parquet"))
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(remote)) != p.SHA256 {
		return errors.New("wrong Parquet digest")
	}
	expected, err := parquet.ReadFile[v1.CleanPosition](filepath.Join(dir, "local", p.Key))
	if err != nil || len(expected) != 3 {
		return errors.New("missing local reference rows")
	}
	got, err := parquet.Read[v1.CleanPosition](bytes.NewReader(remote), int64(len(remote)))
	if err != nil || len(got) != len(expected) {
		return errors.New("cannot read remote Parquet")
	}
	var query result
	data, err = os.ReadFile(filepath.Join(dir, "query.json"))
	if err != nil || json.Unmarshal(data, &query) != nil || len(query.ResultSet.Rows) != len(expected)+1 {
		return errors.New("unexpected Athena row count")
	}
	for i, row := range expected {
		if !same(row, got[i]) {
			return fmt.Errorf("Parquet mismatch at row %d", i)
		}
		fields := query.ResultSet.Rows[i+1].Data
		if len(fields) != 10 {
			return errors.New("unexpected Athena column count")
		}
		cells := make([]*string, len(fields))
		for j, f := range fields {
			cells[j] = f.VarCharValue
		}
		if !matches(row, cells) {
			return fmt.Errorf("Athena mismatch at row %d", i)
		}
	}
	return nil
}

func same(a, b v1.CleanPosition) bool {
	if (a.GapS == nil) != (b.GapS == nil) || a.GapS != nil && *a.GapS != *b.GapS {
		return false
	}
	if math.Abs(a.XM-b.XM) > 1e-6 || math.Abs(a.YM-b.YM) > 1e-6 || math.IsNaN(b.XM) || math.IsNaN(b.YM) {
		return false
	}
	a.GapS, b.GapS = nil, nil
	a.XM, a.YM = b.XM, b.YM
	return a == b
}

func matches(p v1.CleanPosition, v []*string) bool {
	for i, want := range map[int]string{0: p.PhoneID, 1: strconv.FormatInt(p.MeasuredMS, 10), 5: strconv.FormatInt(p.AvailableMS, 10), 9: p.QualityFlag} {
		if v[i] == nil || *v[i] != want {
			return false
		}
	}
	numbers := map[int]float64{2: p.LatDeg, 3: p.LonDeg, 4: p.AccuracyM, 6: p.XM, 7: p.YM}
	if p.GapS != nil {
		numbers[8] = *p.GapS
	} else if v[8] != nil {
		return false
	}
	for i, want := range numbers {
		if v[i] == nil {
			return false
		}
		got, err := strconv.ParseFloat(*v[i], 64)
		if err != nil || math.IsNaN(got) || math.Abs(want-got) > 1e-6 {
			return false
		}
	}
	return true
}
