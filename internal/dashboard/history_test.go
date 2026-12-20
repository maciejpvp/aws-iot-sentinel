package dashboard

import (
	"encoding/json"
	"testing"
	"time"
)

func TestHistoryRange(t *testing.T) {
	files := map[string]json.RawMessage{
		"profile": []byte(`{"evidence_path":"proof","places":[{"place_id":"a","lon_deg":-73.99,"lat_deg":40.75},{"place_id":"unused","lon_deg":-73.98,"lat_deg":40.75}],"predictions":[{"decision_ms":100,"candidate_id":"unused"},{"decision_ms":90000000}]}`),
		"events": []byte(`{"visits":[{"start_ms":100,"end_ms":200},{"place_id":"a","start_ms":0,"end_ms":100},
 {"place_id":"a","start_ms":90000000,"end_ms":90001000},{"place_id":"a","start_ms":300},
 {"place_id":"a","start_ms":0,"end_ms":1100},{"place_id":"a","start_ms":89999000,"end_ms":90001000}],"trips":[
 {"origin":"a","destination":"b","start_ms":10,"end_ms":101,"from_visit_id":"v"},
 {"origin":"a","destination":"b","start_ms":110,"end_ms":200},
 {"origin":"a","destination":"b","start_ms":86400000,"end_ms":86400100},
 {"origin":"a","destination":"b","start_ms":90000000,"end_ms":90000100}],
 "encounters":[{"start_ms":5,"end_ms":90000100}]}`),
		"proof": []byte(`{"items":[{"source_id":"v","review_start_ms":5,"review_end_ms":115}]}`),
	}
	geo, _ := newGeocoder(nil)
	result, err := deviceHistory(files, phoneRef{Profile: "profile", Events: "events"}, 100, 90000000, time.UTC, geo)
	if err != nil {
		t.Fatal(err)
	}
	events := result["events"].(map[string]any)
	visits := events["visits"].([]stay)
	if len(visits) != 2 || visits[0] != (stay{"a", 100, 1100, true, false}) || visits[1] != (stay{"a", 89999000, 90000000, false, true}) {
		t.Fatal("wrong visit clipping")
	}
	repeats := events["recurring"].([]recurring)
	if len(events["trips"].([]trip)) != 3 || len(repeats) != 1 || repeats[0].Days != 2 || repeats[0].Trips != 2 {
		t.Fatal("wrong departures")
	}
	proof := result["evidence"].([]evidence)
	if len(proof) != 1 || proof[0].From != 100 {
		t.Fatal("unclipped evidence")
	}
	profile := result["profile"].(map[string]any)
	labels := profile["labels"].(map[string]label)
	if labels["a"].Name == "" || labels["unused"].Name == "" {
		t.Fatal("missing stop or prediction label")
	}
	places := profile["places"].([]map[string]any)
	if len(places) != 1 || places[0]["visit_days"] != int64(2) || places[0]["dwell_s"] != float64(2) || len(profile["predictions"].([]map[string]any)) != 1 {
		t.Fatal("wrong profile range")
	}
}
