package telemetry

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"testing/iotest"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func TestRawFixture(t *testing.T) {
	root, err := os.OpenRoot("../../testdata")
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	read := func(key string) []byte {
		data, err := root.ReadFile(key)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	m, err := v1.DecodeManifest(read("control/r01/input.json"))
	if err != nil {
		t.Fatal(err)
	}
	mqtt, err := v1.DecodePosition(read("mqtt-position.json"))
	if err != nil {
		t.Fatal(err)
	}
	obj := m.Objects[0]
	data := read(obj.Key)
	sum := sha256.Sum256(data)
	if hex.EncodeToString(sum[:]) != obj.SHA256 {
		t.Fatal("fixture checksum mismatch")
	}
	var rows []v1.Position
	err = ReadRaw(bytes.NewReader(data), func(p v1.Position) error {
		rows = append(rows, p)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 3 || rows[2] != mqtt || m.Expected[0] != (v1.Expectation{PhoneID: mqtt.PhoneID, UniquePositions: 3}) {
		t.Fatal("b29a, MQTT and manifest disagree")
	}
	for i, row := range rows {
		if row.PhoneID != mqtt.PhoneID || row.MeasuredMS != 1772452770000+int64(i)*15000 {
			t.Fatalf("unexpected key at record %d", i+1)
		}
	}
}

func TestRawFailures(t *testing.T) {
	const record = `{"phone_id":"p017","measured_ms":1772452800000,"lat_deg":0,"lon_deg":0,"accuracy_m":10}`
	ignore := func(v1.Position) error { return nil }
	full := record + strings.Repeat(" ", maxRecordBytes-len(record))
	if err := ReadRaw(strings.NewReader(full+"\n"), ignore); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{
		"empty": "", "blank": record + "\n\n", "missing LF": record,
		"CRLF": record + "\r\n", "malformed": record + "\n{\n",
		"oversized": full + " \n",
	} {
		t.Run(name, func(t *testing.T) {
			if err := ReadRaw(strings.NewReader(data), ignore); err == nil {
				t.Fatal("expected invalid NDJSON")
			}
		})
	}
	failure := errors.New("interrupted")
	stream := io.MultiReader(strings.NewReader(record+"\n"), iotest.ErrReader(failure))
	if err := ReadRaw(stream, ignore); !errors.Is(err, failure) {
		t.Fatal("lost read error")
	}
	stop := func(v1.Position) error { return failure }
	if err := ReadRaw(strings.NewReader(record+"\n"), stop); !errors.Is(err, failure) {
		t.Fatal("lost consumer error")
	}
}
