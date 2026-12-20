package population

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

// One synthetic owner contributes through one stable observation stream.
type Resident struct {
	Phone, Home string
	Trips       []Departure
	Person      v1.Person
	Visits      []v1.Visit
}
type Segment struct {
	Axis, Value string
	Size        int
	Available   map[string]bool
}
type ActivityCell struct {
	owners                                   []int
	Start, End                               int64
	Category, DayType, Period, Area, Weekday string
	Visits                                   int
	Minutes                                  float64
	MorningCount, MorningMinutes             int
}
type Activity struct {
	residents []Resident
	members   map[string][]int
	Segments  map[string]Segment
	Weeks     [][2]int64
	cells     map[string][]ActivityCell
	mornings  map[string][]ActivityCell
}
type stop struct {
	owner                      int
	period, day, area, weekday string
	first                      int
	minutes                    float64
}

var ActivityFields = map[string][]string{
	"category":     {"Wszystkie", "Park", "Gastronomia", "Handel i usługi"},
	"area":         regionNames(),
	"weekday_name": {"Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"},
	"day_type":     {"Pon.–pt.", "Weekend"},
	"day_period":   {"00–06", "06–12", "12–18", "18–24"},
}

func regionNames() []string {
	var names []string
	for _, r := range Regions {
		names = append(names, r.Name)
	}
	return names
}

func enough(stops []stop) bool {
	seen := map[int]bool{}
	for _, s := range stops {
		seen[s.owner] = true
		if len(seen) >= Minimum {
			return true
		}
	}
	return false
}

// Split only when every published part has enough distinct owners. Sparse
// parts are pooled, never released alongside their unsuppressed complement.
func partition(stops []stop, key func(stop) string) map[string][]stop {
	bins := map[string][]stop{}
	for _, s := range stops {
		k := key(s)
		bins[k] = append(bins[k], s)
	}
	var rest []stop
	for k, ss := range bins {
		if !enough(ss) {
			delete(bins, k)
			rest = append(rest, ss...)
		}
	}
	if len(rest) > 0 {
		if !enough(rest) {
			// Merge the smallest visible part with the remainder, breaking ties by label.
			var pick string
			for k, ss := range bins {
				if pick == "" || len(ss) < len(bins[pick]) || len(ss) == len(bins[pick]) && k < pick {
					pick = k
				}
			}
			rest = append(rest, bins[pick]...)
			delete(bins, pick)
		}
		bins[""] = rest
	}
	return bins
}

func weekIndex(weeks [][2]int64, at int64) int {
	w, found := slices.BinarySearchFunc(weeks, at, func(window [2]int64, t int64) int {
		if window[1] <= t {
			return -1
		}
		if window[0] > t {
			return 1
		}
		return 0
	})
	if !found {
		return -1
	}
	return w
}

func splitActivity(week [2]int64, category string, stops []stop) []ActivityCell {
	var cells []ActivityCell
	for day, ds := range partition(stops, func(s stop) string { return s.day }) {
		for period, ps := range partition(ds, func(s stop) string { return s.period }) {
			for area, local := range partition(ps, func(s stop) string { return s.area }) {
				for weekday, part := range partition(local, func(s stop) string { return s.weekday }) {
					cell := ActivityCell{Start: week[0], End: week[1], Category: category, DayType: day, Period: period, Area: area, Weekday: weekday, Visits: len(part)}
					for _, s := range part {
						cell.Minutes += s.minutes
						cell.owners = append(cell.owners, s.owner)
					}
					cells = append(cells, cell)
				}
			}
		}
	}
	return cells
}

func NewActivity(residents []Resident, pois []POI, start, end int64, zone *time.Location) Activity {
	a := Activity{residents: residents, members: map[string][]int{}, Segments: map[string]Segment{}, cells: map[string][]ActivityCell{}, mornings: map[string][]ActivityCell{}}
	// Align backwards to the last complete local day. A DST week need not be 168 hours.
	endTime := time.UnixMilli(end).In(zone)
	bound := time.Date(endTime.Year(), endTime.Month(), endTime.Day(), 0, 0, 0, 0, zone)
	for bound.AddDate(0, 0, -7).UnixMilli() >= start {
		prev := bound.AddDate(0, 0, -7)
		a.Weeks = append(a.Weeks, [2]int64{prev.UnixMilli(), bound.UnixMilli()})
		bound = prev
	}
	slices.Reverse(a.Weeks)
	nearby := nearbyIndex(pois)
	kinds := map[string]string{}
	for _, p := range pois {
		kinds[p.ID] = p.Kind
	}
	type bucket struct {
		week     int
		category string
	}
	observations := make([]map[bucket][]stop, len(residents))
	axes := map[string]map[string][]int{}
	for i, r := range residents {
		p := r.Person
		age := "18–44"
		if p.Age >= 45 {
			age = "45+"
		}
		for axis, value := range map[string]string{"age": age, "occupation": p.Occupation, "nationality": p.Nationality} {
			if value == "" {
				continue
			}
			if axes[axis] == nil {
				axes[axis] = map[string][]int{}
			}
			axes[axis][value] = append(axes[axis][value], i)
		}
		observations[i] = map[bucket][]stop{}
		first := map[string]int64{}

		for _, v := range r.Visits {
			if v.IsOpen || v.EndMS == nil || *v.EndMS <= v.StartMS || *v.EndMS > end || *v.EndMS-v.StartMS > 6*Hour || v.RadiusP90M > 80 {
				continue
			}
			w := weekIndex(a.Weeks, v.StartMS)
			if w < 0 {
				continue
			}
			kind := kinds[nearby(v.XM, v.YM).id]
			if !slices.Contains(ActivityFields["category"][1:], kind) {
				continue
			}
			t := time.UnixMilli(v.StartMS).In(zone)
			day := ActivityFields["day_type"][0]
			if t.Weekday() == time.Saturday || t.Weekday() == time.Sunday {
				day = ActivityFields["day_type"][1]
			}
			key := bucket{w, kind}
			date := t.Format(time.DateOnly)
			visit := stop{owner: i, weekday: ActivityFields["weekday_name"][t.Weekday()], period: ActivityFields["day_period"][t.Hour()/6], day: day, area: Cell(v.XM, v.YM).Region(), minutes: float64(*v.EndMS-v.StartMS) / 60000}
			if t.Hour() >= 6 && t.Hour() < 12 && (first[date] == 0 || first[date] > v.StartMS) {
				first[date] = v.StartMS
			}
			observations[i][key] = append(observations[i][key], visit)
		}
		for _, at := range first {
			t := time.UnixMilli(at).In(zone)
			key := bucket{week: weekIndex(a.Weeks, at)}
			observations[i][key] = append(observations[i][key], stop{owner: i, first: t.Hour()*60 + t.Minute()})
		}
	}
	// Track published complements for each release-wide demographic partition.
	totals := map[bucket]int{}
	for _, obs := range observations {
		for key := range obs {
			totals[key]++
		}
	}
	for axis, bands := range axes {
		visible := map[bucket]int{}
		smallest := map[bucket]string{}
		sizes := map[bucket]int{}
		var other []int
		for name, ids := range bands {
			if len(ids) < Minimum {
				other = append(other, ids...)
				delete(bands, name)
			}
		}
		if len(other) >= Minimum {
			bands["Pozostałe"] = other
		}
		for name, ids := range bands {
			if small(len(residents) - len(ids)) {
				continue
			}
			id := axis + "/" + name
			a.members[id] = ids
			a.Segments[id] = Segment{axis, name, len(ids), map[string]bool{"Wszystkie": true}}
			buckets := map[bucket][]stop{}
			for _, i := range ids {
				for key, ss := range observations[i] {
					buckets[key] = append(buckets[key], ss...)
				}
			}
			for key, ss := range buckets {
				if !enough(ss) {
					continue
				}
				owners := map[int]bool{}
				for _, s := range ss {
					owners[s.owner] = true
				}
				count := len(owners)
				visible[key] += count
				if sizes[key] == 0 || count < sizes[key] || count == sizes[key] && id < smallest[key] {
					sizes[key] = count
					smallest[key] = id
				}
				week := a.Weeks[key.week]
				if key.category == "" {
					cell := ActivityCell{Start: week[0], End: week[1], Category: "Pierwsza wizyta", MorningCount: len(ss)}
					for _, s := range ss {
						cell.MorningMinutes += s.first
					}
					a.mornings[id] = append(a.mornings[id], cell)
					continue
				}
				a.cells[id] = append(a.cells[id], splitActivity(week, key.category, ss)...)
			}
			slices.SortFunc(a.mornings[id], func(x, y ActivityCell) int { return int(x.Start - y.Start) })
			slices.SortFunc(a.cells[id], func(x, y ActivityCell) int {
				if x.Start != y.Start {
					return int(x.Start - y.Start)
				}
				return strings.Compare(x.Category+x.DayType+x.Period+x.Area+x.Weekday, y.Category+y.DayType+y.Period+y.Area+y.Weekday)
			})
		}
		// An independently visible total must not reveal a small missing band by subtraction.
		for key, n := range visible {
			if !small(totals[key] - n) {
				continue
			}
			id := smallest[key]
			match := func(c ActivityCell) bool {
				return c.Start == a.Weeks[key.week][0] && (key.category == "" || key.category == c.Category)
			}
			if key.category == "" {
				a.mornings[id] = slices.DeleteFunc(a.mornings[id], match)
			} else {
				a.cells[id] = slices.DeleteFunc(a.cells[id], match)
			}
		}
	}
	for id, segment := range a.Segments {
		for _, c := range a.cells[id] {
			for _, v := range []string{c.Category, c.DayType, c.Area, c.Weekday, c.Period} {
				if v != "" {
					segment.Available[v] = true
				}
			}
		}
		if len(a.cells[id]) == 0 && len(a.mornings[id]) == 0 {
			delete(a.Segments, id)
			delete(a.members, id)
		}
	}
	return a
}

type ActivityQuery struct {
	Overview bool      `json:"overview,omitempty"`
	Segment  string    `json:"segment"`
	Morning  bool      `json:"morning,omitempty"`
	Root     Condition `json:"root"`
}
type ActivityResult struct {
	Overview *Analysis `json:",omitempty"`
	SQL      string
	Size     int
	Cells    []ActivityCell
}

func activityRule(c Condition) (string, predicate[ActivityCell], error) {
	var v string
	if json.Unmarshal(c.Value, &v) != nil || !slices.Contains(ActivityFields[c.Field], v) || c.Op != "=" && c.Op != "<>" {
		return "", nil, invalidGroup
	}
	if c.Field == "category" && v == "Wszystkie" {
		if c.Op != "=" {
			return "", nil, invalidGroup
		}
		return "TRUE", func(ActivityCell) bool { return true }, nil
	}
	return c.Field + " " + c.Op + " '" + strings.ReplaceAll(v, "'", "''") + "'", func(row ActivityCell) bool {
		field := row.Category
		switch c.Field {
		case "weekday_name":
			field = row.Weekday
		case "area":
			field = row.Area
		case "day_type":
			field = row.DayType
		case "day_period":
			field = row.Period
		}
		return field != "" && (field == v) == (c.Op == "=")
	}, nil
}

func allCategories(c Condition) bool {
	if len(c.Children) == 1 {
		return allCategories(c.Children[0])
	}
	var value string
	return c.Field == "category" && c.Op == "=" && json.Unmarshal(c.Value, &value) == nil && value == "Wszystkie"
}

func (a Activity) Evaluate(ctx context.Context, from, until int64, queries []ActivityQuery) ([]ActivityResult, error) {
	if len(queries) < 1 || len(queries) > 2 || from >= until {
		return nil, invalidGroup
	}
	results := make([]ActivityResult, len(queries))
	tests := make([]predicate[ActivityCell], len(queries))
	for i, q := range queries {
		s, ok := a.Segments[q.Segment]
		if !ok || s.Size < Minimum || s.Axis != a.Segments[queries[0].Segment].Axis || q.Morning != queries[0].Morning || q.Morning && q.Overview {
			return nil, invalidGroup
		}
		budget := 64
		where, test, err := compile(q.Root, 0, &budget, activityRule)
		if err != nil {
			return nil, err
		}
		if q.Morning && !allCategories(q.Root) {
			return nil, invalidGroup
		}
		tests[i] = test
		results[i] = ActivityResult{Size: s.Size, Cells: []ActivityCell{}, SQL: fmt.Sprintf(`SELECT week_start, week_end, category, day_type, day_period, area, weekday_name,
       population_size, visits, dwell_min
FROM synthetic_activity_v1
WHERE segment_key = '%s' AND contributors >= %d
  AND week_start >= %d AND week_end <= %d
  AND %s
ORDER BY week_start, category, day_type, day_period`, strings.ReplaceAll(q.Segment, "'", "''"), Minimum, from, until, where)}
		if q.Morning {
			results[i].SQL = fmt.Sprintf(`SELECT week_start, week_end, population_size, morning_count, morning_minutes,
       1.0 * morning_minutes / morning_count AS mean_local_minute
FROM synthetic_mornings_v1
WHERE segment_key = '%s' AND contributors >= %d
  AND week_start >= %d AND week_end <= %d
ORDER BY week_start`, strings.ReplaceAll(q.Segment, "'", "''"), Minimum, from, until)
		}
	}
	for i, q := range queries {
		rows := a.cells[q.Segment]
		if q.Morning {
			rows = a.mornings[q.Segment]
		}
		for _, cell := range rows {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			if cell.Start >= from && cell.End <= until && tests[i](cell) {
				results[i].Cells = append(results[i].Cells, cell)
			}
		}
	}
	return results, nil
}
