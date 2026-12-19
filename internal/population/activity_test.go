package population

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func TestSyntheticActivity(t *testing.T) {
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 3, 2, 0, 0, 0, 0, zone)
	from, until := start.UnixMilli(), start.AddDate(0, 0, 7).UnixMilli()
	visit := func(hour int) v1.Visit {
		at := start.Add(time.Duration(hour) * time.Hour).UnixMilli()
		end := at + Hour/2
		return v1.Visit{StartMS: at, EndMS: &end}
	}
	roster := make([]Resident, 20)
	for i := range roster {
		age := 25
		if i >= 10 {
			age = 60
		}
		roster[i] = Resident{Person: v1.Person{Age: age, Occupation: "office", Nationality: "US"}, Visits: []v1.Visit{visit(10), visit(8), visit(15), {IsOpen: true, StartMS: from}}}
	}
	// One afternoon has a different category of day and must be coarsened, not published alone.
	roster[0].Visits = append(roster[0].Visits, visit(135))
	pois := []POI{{ID: "park", Kind: "Park", Lon: -73.99, Lat: 40.75}}
	a := NewActivity(roster, pois, from, until, zone)
	if len(a.Weeks) != 1 || until-from != 167*Hour {
		t.Fatal(a.Weeks)
	}
	var groups []ActivityQuery
	if err := json.Unmarshal([]byte(`[
 {"segment":"age/18–44","root":{"op":"AND","children":[{"field":"category","op":"=","value":"Wszystkie"}]}},
 {"segment":"age/45+","root":{"field":"category","op":"=","value":"Wszystkie"}}]`), &groups); err != nil {
		t.Fatal(err)
	}
	results, err := a.Evaluate(t.Context(), from, until, groups)
	if err != nil {
		t.Fatal(err)
	}
	var count int
	var minutes float64
	for _, cell := range results[0].Cells {
		if cell.Visits < Minimum || cell.DayType != "" || cell.Category != "Park" {
			t.Fatal(cell)
		}
		count += cell.Visits
		minutes += cell.Minutes
	}
	if count != 31 || minutes != 930 || results[0].Size != 10 {
		t.Fatal(results)
	}
	if r, _ := a.Evaluate(t.Context(), from+Hour, until, groups); len(r[0].Cells) != 0 {
		t.Fatal("partial window disclosed")
	}
	if r, _ := a.Evaluate(t.Context(), from, until, groups); !reflect.DeepEqual(r, results) {
		t.Fatal("unstable query")
	}
	groups[0].Morning = true
	if _, err := a.Evaluate(t.Context(), from, until, groups); err == nil {
		t.Fatal("mixed metric")
	}
	groups[1].Morning = true
	r, err := a.Evaluate(t.Context(), from, until, groups)
	if err != nil || len(r[0].Cells) != 1 || r[0].Cells[0].MorningCount != 10 || r[0].Cells[0].MorningMinutes != 4800 || !strings.Contains(r[0].SQL, "synthetic_mornings_v1") {
		t.Fatal(err, r)
	}
	groups[0].Morning = false
	groups[1].Morning = false
	groups[1].Segment = "occupation/office"
	if _, err := a.Evaluate(t.Context(), from, until, groups); err == nil {
		t.Fatal("demographic intersection")
	}
	groups = groups[:1]
	groups[0].Root = Condition{Field: "day_type", Op: "<>", Value: json.RawMessage(`"Weekend"`)}
	if r, err := a.Evaluate(t.Context(), from, until, groups); err != nil || len(r[0].Cells) > 0 {
		t.Fatal("coarsened day matched exclusion")
	}
	for _, field := range []string{"age", "device", "nationality", "category", "movement", "owner_id"} {
		groups[0].Root = Condition{Field: field, Op: "=", Value: json.RawMessage(`"Park' OR TRUE --"`)}
		if _, err := a.Evaluate(t.Context(), from, until, groups); err == nil {
			t.Fatal(field)
		}
	}
	// Many visits from nine people cannot qualify. Hide the complementary age band too.
	roster[0].Visits = nil
	b := NewActivity(roster, pois, from, until, zone)
	if len(b.cells["age/18–44"]) != 0 || len(b.cells["age/45+"]) != 0 || len(b.mornings["age/45+"]) != 0 {
		t.Fatal("small complement exposed")
	}
}
