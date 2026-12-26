package v1

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"strings"
	"time"
)

// CleanRequest is shared by the local worker and Batch.
type CleanRequest struct {
	SchemaVersion  int    `json:"schema_version"`
	RunID          string `json:"run_id"`
	ReleaseID      string `json:"release_id"`
	AttemptID      string `json:"attempt_id"`
	InputManifest  string `json:"input_manifest"`
	RulesVersion   string `json:"rules_version"`
	FromLocalDate  string `json:"from_local_date"`
	UntilLocalDate string `json:"until_local_date"`
}

func DecodeCleanRequest(data []byte) (CleanRequest, error) {
	var r CleanRequest
	if err := json.Unmarshal(data, &r, json.RejectUnknownMembers(true)); err != nil {
		return CleanRequest{}, errors.New("invalid clean request")
	}
	if err := r.ValidateRequest(); err != nil {
		return CleanRequest{}, err
	}
	return r, nil
}

func (r CleanRequest) ValidateRequest() error {
	if r.SchemaVersion != 1 || !validID(r.RunID) || !validID(r.ReleaseID) || !validID(r.AttemptID) ||
		!ValidObjectKey(r.InputManifest) ||
		!strings.HasPrefix(r.InputManifest, "control/"+r.RunID+"/") || r.RulesVersion == "" {
		return errors.New("invalid clean request")
	}
	start, err1 := time.Parse(time.DateOnly, r.FromLocalDate)
	end, err2 := time.Parse(time.DateOnly, r.UntilLocalDate)
	if err1 != nil || err2 != nil || !start.Before(end) {
		return errors.New("invalid local date range")
	}
	return nil
}

// Partition keys live in the path, never in the Parquet row.
type CleanPosition struct {
	PhoneID     string   `parquet:"phone_id"`
	MeasuredMS  int64    `parquet:"measured_ms"`
	LatDeg      float64  `parquet:"lat_deg"`
	LonDeg      float64  `parquet:"lon_deg"`
	AccuracyM   float64  `parquet:"accuracy_m"`
	AvailableMS int64    `parquet:"available_ms"`
	XM          float64  `parquet:"x_m"`
	YM          float64  `parquet:"y_m"`
	GapS        *float64 `parquet:"gap_s,optional"`
	QualityFlag string   `parquet:"quality_flag"`
}

type CleanPartition struct {
	EventDate string `json:"event_date"`
	Key       string `json:"key"`
	Rows      int64  `json:"rows"`
	SHA256    string `json:"sha256"`
}

type CleanManifest struct {
	CleanRequest
	InputSHA256 string           `json:"input_sha256"`
	RawRows     int64            `json:"raw_rows"`
	CleanRows   int64            `json:"clean_rows"`
	Rejected    int64            `json:"rejected,omitempty"`
	Duplicates  int64            `json:"duplicates"`
	LowAccuracy int64            `json:"low_accuracy"`
	Partitions  []CleanPartition `json:"partitions"`
}

func (r CleanRequest) ManifestKey() string {
	return "control/" + r.RunID + "/" + r.ReleaseID + "/clean.json"
}

type RecordRef struct {
	Object int `json:"object_index"`
	Line   int `json:"line"`
}

type Conflict = Quarantine

type Quarantine struct {
	Reason        string      `json:"reason"`
	SchemaVersion int         `json:"schema_version"`
	InputSHA256   string      `json:"input_sha256"`
	Records       []RecordRef `json:"records"`
}

func (r CleanRequest) PartitionKey(day string) string {
	const key = "clean/positions/v1/run_id=%s/release_id=%s/attempt_id=%s/event_date=%s/part-00000.parquet"
	return fmt.Sprintf(key, r.RunID, r.ReleaseID, r.AttemptID, day)
}

// ValidatePartitions checks the same ordered list for Glue and feature consumers.
func (m CleanManifest) ValidatePartitions() error {
	if m.SchemaVersion != 1 || m.CleanRows <= 0 || m.LowAccuracy < 0 || m.LowAccuracy > m.CleanRows || m.RawRows < m.CleanRows || m.Rejected < 0 || m.Duplicates < 0 || m.RawRows-m.CleanRows-m.Rejected != m.Duplicates {
		return errors.New("invalid Clean balance")
	}
	var rows int64
	previous := ""
	for _, p := range m.Partitions {
		if sum, err := hex.DecodeString(p.SHA256); err != nil || len(sum) != sha256.Size {
			return errors.New("invalid Clean digest")
		}
		if _, err := time.Parse(time.DateOnly, p.EventDate); err != nil || p.EventDate <= previous ||
			p.Rows <= 0 || p.Rows > m.CleanRows-rows || p.Key != m.PartitionKey(p.EventDate) {
			return errors.New("invalid Clean partition")
		}
		previous = p.EventDate
		rows += p.Rows
	}
	if rows != m.CleanRows {
		return errors.New("invalid Clean manifest")
	}

	return nil
}
