package release

import (
	"encoding/json"
	"os"
	"testing"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/mobility"
)

func TestLoad(t *testing.T) {
	ctx := t.Context()
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	store := adapters.Files{Root: root}
	e := edition{Publisher: Publisher{Store: store}, clean: v1.CleanManifest{CleanRequest: v1.CleanRequest{RunID: "r01", ReleaseID: "v01"}}, day: mobility.Day{CutoffMS: 1000}, hashes: map[string]string{}}
	for _, key := range []string{"district.geojson", "population/hourly", "predictions/index", "city/day", "profiles/p", "events/p", "evidence/p", "gps/hour"} {
		doc := record{}
		if len(e.hashes) >= 4 {
			doc["phone_id"] = "p"
		}
		if key == "profiles/p" {
			doc["evidence_path"] = "evidence/p"
		}
		if err := e.save(ctx, key, doc); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := Load(ctx, store); err == nil {
		t.Fatal("exposed partial release")
	}
	phone := record{"phone_id": "p", "profile": "profiles/p", "events": "events/p", "gps_hours": []record{{"path": "gps/hour"}}}
	manifest := record{"schema_version": 1, "sha256": e.hashes, "basemap": "district.geojson", "population": "population/hourly", "predictions": "predictions/index", "days": []record{{"city": "city/day", "phones": []record{phone}}}}
	if err := e.save(ctx, "manifest.json", manifest); err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile("truth.json", []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	files, err := Load(ctx, store)
	if err != nil || len(files) != 9 || files["truth.json"] != nil {
		t.Fatalf("wrong release: %v", err)
	}
	if err := e.save(ctx, "manifest.json", manifest); err == nil {
		t.Fatal("replaced manifest")
	}
	bad := []byte(`{"run_id":"r01","release_id":"v02","phone_id":"p","as_of_ms":1000}`)
	if err := root.WriteFile("gps/hour", bad, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(ctx, store); err == nil {
		t.Fatal("accepted corrupt slice")
	}
	e.hashes["gps/hour"] = digest(bad)
	data, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	if err := root.WriteFile("manifest.json", data, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(ctx, store); err == nil {
		t.Fatal("accepted foreign release")
	}
}

func TestGPSRange(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if err = root.MkdirAll("gps/p", 0700); err != nil {
		t.Fatal(err)
	}
	store := adapters.Files{Root: root}
	days := []GPSDay{{DayMS, "gps/p/first"}, {2 * DayMS, "gps/p/second"}, {3 * DayMS, "gps/p/missing"}}
	hashes := map[string]string{}
	for _, d := range days[:2] {
		b, err := json.Marshal(record{"phone_id": "p", "start_ms": d.Start, "points": []GPSPoint{{MeasuredMS: d.Start}, {MeasuredMS: d.Start + DayMS - 1}}})
		if err != nil {
			t.Fatal(err)
		}
		if err = root.WriteFile(d.Path, b, 0600); err != nil {
			t.Fatal(err)
		}
		hashes[d.Path] = digest(b)
	}
	readRange := func() ([]GPSPoint, error) {
		return GPSRange(t.Context(), store, days, hashes, "p", 2*DayMS-1, 3*DayMS-1)
	}
	ps, err := readRange()
	if err != nil || len(ps) != 2 || ps[0].MeasuredMS != 2*DayMS-1 || ps[1].MeasuredMS != 2*DayMS {
		t.Fatalf("midnight range: %v, %d points", err, len(ps))
	}
	hashes[days[0].Path] = "invalid"
	if _, err = readRange(); err == nil {
		t.Fatal("accepted altered partition")
	}
}
