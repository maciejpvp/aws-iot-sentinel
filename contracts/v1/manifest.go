package v1

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"strings"
	"time"
)

type Correction struct {
	Manifest string `json:"manifest"`
	SHA256   string `json:"sha256"`
}

type InputManifest struct {
	CorrectionOf   *Correction   `json:"correction_of,omitempty"`
	SchemaVersion  int           `json:"schema_version"`
	RunID          string        `json:"run_id"`
	Source         string        `json:"source"`
	Timezone       string        `json:"timezone"`
	Objects        []RawObject   `json:"objects"`
	EntitiesSHA256 string        `json:"entities_sha256,omitempty"`
	Expected       []Expectation `json:"expected,omitempty"`
}

type RawObject struct {
	Key         string `json:"key"`
	AvailableMS int64  `json:"available_ms"`
	SHA256      string `json:"sha256"`
}

type Expectation struct {
	PhoneID         string `json:"phone_id"`
	UniquePositions int64  `json:"unique_positions"`
}

func DecodeManifest(data []byte) (InputManifest, error) {
	var m InputManifest
	if err := json.Unmarshal(data, &m, json.RejectUnknownMembers(true)); err != nil {
		return InputManifest{}, errors.New("invalid input manifest JSON")
	}
	switch {
	case m.SchemaVersion != 1:
		return InputManifest{}, errors.New("unsupported schema_version")
	case !validID(m.RunID):
		return InputManifest{}, errors.New("invalid run_id")
	case m.Source != "fixture" && m.Source != "mqtt":
		return InputManifest{}, errors.New("invalid source")
	case strings.TrimSpace(m.Timezone) == "":
		return InputManifest{}, errors.New("missing timezone")
	case len(m.Objects) == 0:
		return InputManifest{}, errors.New("empty object list")
	}

	if sum, err := hex.DecodeString(m.EntitiesSHA256); err != nil || m.EntitiesSHA256 != "" && len(sum) != sha256.Size {
		return InputManifest{}, errors.New("invalid entities digest")
	}
	if ref := m.CorrectionOf; ref != nil {
		sum, err := hex.DecodeString(ref.SHA256)
		if !ValidObjectKey(ref.Manifest) || !strings.HasPrefix(ref.Manifest, "control/"+m.RunID+"/") || err != nil || len(sum) != sha256.Size {
			return InputManifest{}, errors.New("invalid correction reference")
		}
	}
	keys := make(map[string]bool, len(m.Objects))
	for i, obj := range m.Objects {
		sum, err := hex.DecodeString(obj.SHA256)
		switch {
		case !validRawKey(obj.Key) || keys[obj.Key]:
			return InputManifest{}, fmt.Errorf("object %d: invalid or repeated key", i)
		case !unixMillis(obj.AvailableMS):
			return InputManifest{}, fmt.Errorf("object %d: invalid available_ms", i)
		case err != nil || len(sum) != sha256.Size:
			return InputManifest{}, fmt.Errorf("object %d: invalid sha256", i)
		}
		keys[obj.Key] = true
	}

	phones := make(map[string]bool, len(m.Expected))
	for i, e := range m.Expected {
		if !validID(e.PhoneID) || phones[e.PhoneID] || e.UniquePositions <= 0 {
			return InputManifest{}, fmt.Errorf("invalid expectation %d", i)
		}
		phones[e.PhoneID] = true
	}
	return m, nil
}

// ValidObjectKey keeps object names relative to the configured root on both stores.
func ValidObjectKey(key string) bool {
	return fs.ValidPath(key) && key != "." && !strings.ContainsAny(key, "\\\x00\r\n")
}

func validRawKey(key string) bool {
	if !ValidObjectKey(key) {
		return false
	}
	tail, ok := strings.CutPrefix(key, "raw/positions/v1/ingest_date=")
	if !ok {
		return false
	}
	date, _, found := strings.Cut(tail, "/")
	_, err := time.Parse(time.DateOnly, date)
	return found && err == nil
}
