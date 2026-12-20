package population

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

// GroupRow is one disjoint, publishable bucket in population_groups_v1.
type GroupRow struct {
	HourMS                      int64
	Region, Movement            string
	LocalHour, Weekday, Devices int
}

// GroupRows runs once, after publication suppression, before any user predicates.
func (v View) GroupRows(zone *time.Location, synthetic bool) []GroupRow {
	type key struct {
		hour             int64
		region, movement string
	}
	counts := map[key]int{}
	for _, g := range v.Groups {
		if g.HourMS%Hour != 0 || g.HourMS < v.Start || g.HourMS >= v.End || g.Count <= 0 || (!synthetic && small(g.Count)) {
			continue
		}
		counts[key{g.HourMS, g.Region(), g.Movement}] += g.Count
	}
	// Sparse synthetic regions share one residual bucket per hour and class.
	pooled := map[key]int{}
	for k, n := range counts {
		if small(n) {
			delete(counts, k)
			k.region = "Pozostałe rejony"
			pooled[k] += n
		}
	}
	for k, n := range pooled {
		if n >= Minimum {
			counts[k] = n
		}
	}
	rows := make([]GroupRow, 0, len(counts))
	for k, n := range counts {
		t := time.UnixMilli(k.hour).In(zone)
		rows = append(rows, GroupRow{k.hour, k.region, k.movement, t.Hour(), (int(t.Weekday())+6)%7 + 1, n})
	}
	return rows
}

type Condition struct {
	Op       string          `json:"op"`
	Children []Condition     `json:"children,omitempty"`
	Field    string          `json:"field,omitempty"`
	Value    json.RawMessage `json:"value,omitempty"`
}

type predicate[T any] func(T) bool

var invalidGroup = errors.New("invalid group definition")

func compile[T any](c Condition, depth int, budget *int, leaf func(Condition) (string, predicate[T], error)) (string, predicate[T], error) {
	*budget--
	if *budget < 0 || depth > 5 {
		return "", nil, invalidGroup
	}
	if c.Op == "AND" || c.Op == "OR" {
		if len(c.Children) == 0 || c.Field != "" || c.Value != nil || depth == 5 {
			return "", nil, invalidGroup
		}
		var parts []string
		var tests []predicate[T]
		for _, child := range c.Children {
			sql, test, err := compile(child, depth+1, budget, leaf)
			if err != nil {
				return "", nil, err
			}
			parts = append(parts, sql)
			tests = append(tests, test)
		}
		or := c.Op == "OR"
		return "(" + strings.Join(parts, " "+c.Op+" ") + ")", func(r T) bool {
			for _, test := range tests {
				if test(r) == or {
					return or
				}
			}
			return !or
		}, nil
	}
	if c.Children != nil {
		return "", nil, invalidGroup
	}
	return leaf(c)
}

func deviceRule(c Condition) (string, predicate[GroupRow], error) {
	switch c.Field {
	case "movement", "region":
		var s string
		if json.Unmarshal(c.Value, &s) != nil || (c.Op != "=" && c.Op != "<>") {
			return "", nil, invalidGroup
		}
		if c.Field == "movement" {
			if !slices.Contains([]string{"stationary", "local", "long", "partial"}, s) {
				return "", nil, invalidGroup
			}
		} else if s != "Pozostałe rejony" && !slices.ContainsFunc(Regions, func(r Region) bool { return r.Name == s }) {
			return "", nil, invalidGroup
		}
		return c.Field + " " + c.Op + " '" + strings.ReplaceAll(s, "'", "''") + "'", func(r GroupRow) bool {
			value := r.Region
			if c.Field == "movement" {
				value = r.Movement
			}
			return (value == s) == (c.Op == "=")
		}, nil
	case "local_hour", "iso_day":
		var n int
		if string(c.Value) == "null" || json.Unmarshal(c.Value, &n) != nil || (c.Field == "local_hour" && (n < 0 || n > 23)) || (c.Field == "iso_day" && (n < 1 || n > 7)) {
			return "", nil, invalidGroup
		}
		test := map[string]func(int) bool{
			"=": func(v int) bool { return v == n }, "<>": func(v int) bool { return v != n },
			">=": func(v int) bool { return v >= n }, "<=": func(v int) bool { return v <= n },
		}[c.Op]
		if test == nil {
			return "", nil, invalidGroup
		}
		return c.Field + " " + c.Op + " " + strconv.Itoa(n), func(r GroupRow) bool {
			if c.Field == "iso_day" {
				return test(r.Weekday)
			}
			return test(r.LocalHour)
		}, nil
	}
	return "", nil, invalidGroup
}

type GroupResult struct {
	Regions map[string]int
	SQL     string
	Series  []Sample
}

// EvaluateGroups validates both trees before scanning the same release and window.
func EvaluateGroups(ctx context.Context, rows []GroupRow, from, until int64, groups []Condition) ([]GroupResult, error) {
	if len(groups) < 1 || len(groups) > 2 || from <= 0 || until <= from || until-from > 366*24*Hour || from%Hour != 0 || until%Hour != 0 {
		return nil, invalidGroup
	}
	results := make([]GroupResult, len(groups))
	tests := make([]predicate[GroupRow], len(groups))
	for i, g := range groups {
		budget := 64
		where, test, err := compile(g, 0, &budget, deviceRule)
		if err != nil {
			return nil, err
		}
		tests[i] = test
		results[i].SQL = fmt.Sprintf(`SELECT hour_ms, sum(devices) AS total,
  sum(CASE WHEN movement <> 'partial' THEN devices ELSE 0 END) AS classified,
  sum(CASE WHEN movement IN ('local', 'long') THEN devices ELSE 0 END) AS moving
FROM population_groups_v1
WHERE hour_ms >= %d AND hour_ms < %d
  AND devices >= %d
  AND %s
GROUP BY hour_ms
ORDER BY hour_ms`, from, until, Minimum, where)
		results[i].Regions = map[string]int{}
		results[i].Series = make([]Sample, (until-from)/Hour)
		for j := range results[i].Series {
			results[i].Series[j].HourMS = from + int64(j)*Hour
		}
	}
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if r.Devices < Minimum || r.HourMS < from || r.HourMS >= until {
			continue
		}
		for i, test := range tests {
			if test(r) {
				results[i].Regions[r.Region] += r.Devices
				results[i].Series[(r.HourMS-from)/Hour].add(r.Movement, r.Devices)
			}
		}
	}
	for j := range results[0].Series {
		if results[0].Series[j].Total == 0 || len(groups) == 2 && (results[0].Series[j].Classified == 0 || results[1].Series[j].Classified == 0) {
			for _, result := range results {
				result.Series[j] = Sample{HourMS: result.Series[j].HourMS, Total: -1}
			}
		}
	}
	return results, nil
}
