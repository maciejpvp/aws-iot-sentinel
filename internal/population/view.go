// Package population materializes disjoint hourly cohorts from verified Clean partitions.
package population

import (
	"math"
	"slices"
	"strings"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

const Hour int64 = 3600000
const Side = 250
const Minimum = 10

type Location struct{ X, Y int }

func Cell(x, y float64) Location {
	return Location{int(math.Floor(x / Side)), int(math.Floor(y / Side))}
}

type Region struct {
	Name     string
	Lon, Lat float64
}
type Observation struct {
	DeviceID string
	At       int64
	X, Y     float64
}
type span struct{ first, last Observation }
type Key struct {
	HourMS int64
	Location
	Movement string
}
type PopulationGroup struct {
	Key
	Count   int
	Members []string `json:",omitempty"`
	DX, DY  float64
}
type TrackPoint [3]int64
type Tracks map[string][]TrackPoint
type View struct {
	Index      ContextIndex     `json:"-"`
	Tracks     map[int64]Tracks `json:",omitempty"`
	Start, End int64
	Groups     []PopulationGroup
}
type Builder struct {
	View
	Synthetic bool
	partition int64
	spans     map[int64]map[string]span
}

// Observe consumes UTC partitions in order. Within a partition rows may arrive in any order.
func (b *Builder) Observe(p v1.CleanPosition) {
	h := p.MeasuredMS / Hour * Hour
	// Close at the hour boundary so even a later replay cannot leak late arrivals into training.
	if h < b.Start-29*24*Hour || h >= b.End || p.AvailableMS > h+Hour {
		return
	}
	if b.Synthetic {
		if b.Tracks == nil {
			b.Tracks = map[int64]Tracks{}
		}
		if b.Tracks[h] == nil {
			b.Tracks[h] = Tracks{}
		}
		b.Tracks[h][p.PhoneID] = append(b.Tracks[h][p.PhoneID], TrackPoint{p.MeasuredMS, int64(math.Round(p.XM * 10)), int64(math.Round(p.YM * 10))})
	}
	day := h / (24 * Hour)
	if day != b.partition || b.spans == nil {
		b.flush()
		b.partition = day
		b.spans = make(map[int64]map[string]span)
	}
	if b.spans[h] == nil {
		b.spans[h] = make(map[string]span)
	}
	s := b.spans[h][p.PhoneID]
	q := Observation{p.PhoneID, p.MeasuredMS, p.XM, p.YM}
	if s.first.At == 0 || q.At < s.first.At {
		s.first = q
	}
	if q.At > s.last.At {
		s.last = q
	}
	b.spans[h][q.DeviceID] = s
}
func (b *Builder) flush() {
	for h, devices := range b.spans {
		groups := map[Key]*PopulationGroup{}
		for id, s := range devices {
			dx, dy := s.last.X-s.first.X, s.last.Y-s.first.Y
			distance := math.Hypot(dx, dy)
			kind := "stationary"
			switch {
			case s.last.At-s.first.At < Hour/2:
				kind = "partial"
			case distance >= 1000:
				kind = "long"
			case distance >= 100:
				kind = "local"
			}
			k := Key{h, Cell(s.last.X, s.last.Y), kind}
			if groups[k] == nil {
				groups[k] = &PopulationGroup{Key: k}
			}
			g := groups[k]
			g.Count++
			if b.Synthetic && h >= b.Start {
				g.Members = append(g.Members, id)
				g.DX += math.Round(dx)
				g.DY += math.Round(dy)
			}
		}
		for _, g := range groups {
			if b.Synthetic || g.Count >= Minimum {
				slices.Sort(g.Members)
				b.Groups = append(b.Groups, *g)
			}
		}
	}
	b.spans = nil
}
func (b *Builder) Finish() View {
	b.flush()
	for _, tracks := range b.Tracks {
		for _, points := range tracks {
			slices.SortFunc(points, func(a, b TrackPoint) int { return int(a[0] - b[0]) })
		}
	}
	slices.SortFunc(b.Groups, func(a, c PopulationGroup) int {
		if a.HourMS != c.HourMS {
			return int(a.HourMS - c.HourMS)
		}
		if a.X != c.X {
			return a.X - c.X
		}
		if a.Y != c.Y {
			return a.Y - c.Y
		}
		return strings.Compare(a.Movement, c.Movement)
	})
	return b.View
}

type Filter struct {
	Discovered               bool
	Members                  map[string]bool
	Cohort                   Cohort
	Place, Device            string
	Ages                     map[string]int
	Owners                   map[string]string
	Region, Movement, Origin string
	Cells                    []Location
	From, Until              int64
}
type Sample struct {
	HourMS                    int64
	Total, Classified, Moving int
	Previous, PreviousMoving  *int
	Forecast, Low, High, P    *float64
	N                         int
}
type Analysis struct {
	Routines         *Routines `json:",omitempty"`
	Related, Regions map[string]int

	Visits map[string]int
	Routes []Flow
	Hours  int

	Series           []Sample
	Distribution     []Distribution
	MAE, Correlation *float64
	Cases, Pairs     int
}

// Match wall-clock hours in the release zone. During a fold only matching offsets qualify.
func historicalHour(t time.Time, days int) int64 {
	prev := t.AddDate(0, 0, -days)
	if prev.Hour() != t.Hour() {
		return 0
	}
	_, offset := t.Zone()
	_, prior := prev.Zone()
	if offset == prior {
		return prev.UnixMilli()
	}
	alternate := prev.Add(time.Duration(prior-offset) * time.Second)
	if alternate.Hour() == prev.Hour() {
		return alternate.UnixMilli()
	}
	repeated := func(h time.Time) bool {
		return h.Add(time.Hour).Hour() == h.Hour() || h.Add(-time.Hour).Hour() == h.Hour()
	}
	if repeated(t) || repeated(prev) {
		return 0
	}
	return prev.UnixMilli()
}

func small(n int) bool { return n > 0 && n < Minimum }

func (v View) Analyze(f Filter, zone *time.Location) Analysis {
	a := Analysis{Visits: map[string]int{}}
	members := map[string]int{}
	seen := map[int64]map[string]int{}
	byRegion := map[string]map[string]bool{}
	routes := map[Flow]int{}
	hourly := map[int64]map[Flow]int{}
	private := f.Cohort.MinAge > 0 || f.Members != nil && !f.Discovered
	rows := map[int64][]*PopulationGroup{}
	filterMembers := private || f.Discovered || f.Device != "" || f.Place != "" || f.Origin != ""
	hours := int((v.End - v.Start) / Hour)
	a.Series = make([]Sample, 0, hours)
	a.Distribution = make([]Distribution, 0, hours)
	cells := map[Location]bool{}
	for _, cell := range f.Cells {
		cells[cell] = true
	}
	regions := map[Location]string{}
	bins := map[int64]*Sample{}
	for i := range v.Groups {
		g := &v.Groups[i]
		h := g.HourMS
		if bins[h] == nil {
			bins[h] = &Sample{HourMS: h}
		}
		area := regions[g.Location]
		if area == "" {
			area = g.Location.Region()
			regions[g.Location] = area
		}
		if f.Region != "" && area != f.Region {
			continue
		}
		if f.Movement != "" && f.Movement != g.Movement || len(cells) > 0 && !cells[g.Location] {
			continue
		}
		moving := g.Movement == "long" || g.Movement == "local"
		if f.Cohort.Moving && !moving {
			continue
		}
		score := h >= f.From && (f.Until == 0 || h < f.Until)
		s := bins[h]
		if filterMembers && (len(g.Members) == 0 || v.Index == nil) {
			continue
		}
		if v.Index != nil && (score || filterMembers) {
			ids := g.Members
			if filterMembers && !private {
				if f.Device != "" && !slices.Contains(ids, f.Device) {
					continue
				}
				g = &PopulationGroup{Key: g.Key}
			}
			for _, id := range ids {
				c := v.Index[h][id]
				if f.Device != "" && f.Device != id || f.Place != "" && c.Place != f.Place || f.Origin != "" && c.Origin != f.Origin {
					continue
				}
				owner := f.Owners[id]
				if owner == "" {
					owner = id
				}
				age := f.Ages[id]
				if f.Members != nil && !f.Members[id] || f.Cohort.MinAge > 0 && (age < f.Cohort.MinAge || age > f.Cohort.MaxAge) {
					continue
				}
				if score {
					members[owner] = age
					if byRegion[area] == nil {
						byRegion[area] = map[string]bool{}
					}
					byRegion[area][owner] = true
				}
				if private {
					// Count an owner once, upgrading partial → classified → displaced in any order.
					if seen[h] == nil {
						seen[h] = map[string]int{}
					}
					old := seen[h][owner]
					if old == 0 {
						s.Total++
						seen[h][owner] = 1
					}
					if old < 2 && g.Movement != "partial" {
						s.Classified++
						seen[h][owner] = 2
					}
					if old < 3 && moving {
						s.Moving++
						seen[h][owner] = 3
					}
					continue
				}
				if filterMembers {
					g.Members = append(g.Members, id)
					g.Count++
					if ps := v.Tracks[h][id]; len(ps) > 1 {
						last := ps[len(ps)-1]
						g.DX += math.Round(float64(last[1]-ps[0][1]) / 10)
						g.DY += math.Round(float64(last[2]-ps[0][2]) / 10)
					}
				}
				if score {
					if c.Place != "" {
						a.Visits[c.Place]++
					}
					if moving && c.Origin != "" && c.Origin != area {
						flow := Flow{From: c.Origin, To: area, Movement: g.Movement}
						if hourly[h] == nil {
							hourly[h] = map[Flow]int{}
						}
						hourly[h][flow]++
						routes[flow]++
					}
				}
			}
		}
		if private || g.Count == 0 {
			continue
		}
		s.add(g.Movement, g.Count)
		if h >= v.Start && h < v.End {
			rows[h] = append(rows[h], g)
		}
	}
	a.Related = map[string]int{}
	a.Regions = map[string]int{}
	for name, ids := range byRegion {
		if len(ids) >= Minimum && !small(len(members)-len(ids)) {
			a.Regions[name] = len(ids)
		}
	}
	for name, cohort := range Cohorts {
		if f.Members != nil || cohort.MinAge == 0 {
			continue
		}
		n := 0
		for _, age := range members {
			if age >= cohort.MinAge && age <= cohort.MaxAge {
				n++
			}
		}
		if n >= Minimum && !small(len(members)-n) {
			a.Related[name] = n
		}
	}
	a.Routes = flows(routes)
	if private {
		for h, s := range bins {
			if s.Total < Minimum || small(s.Moving) || small(s.Classified-s.Moving) || small(s.Total-s.Classified) {
				delete(bins, h)
			}
		}
	}
	var absErr, x, y, xx, yy, xy, n float64
	for h := v.Start; h < v.End; h += Hour {
		score := h >= f.From && (f.Until == 0 || h < f.Until)
		d := distribution(rows[h], score, regions)
		d.Flows = flows(hourly[h])
		a.Distribution = append(a.Distribution, d)
		s := bins[h]
		if s == nil || f.Device != "" && s.Total == 0 {
			a.Series = append(a.Series, Sample{HourMS: h, Total: -1})
			continue
		}
		// A retrospective membership must not enter a historical forecast.
		if f.Discovered {
			if score {
				a.Hours += s.Total
			}
			a.Series = append(a.Series, *s)
			continue
		}
		t := time.UnixMilli(h).In(zone)
		history := make([]int, 0, 28)
		var sum, upper float64
		for d := 1; d <= 28; d++ {
			r := bins[historicalHour(t, d)]
			if r == nil || f.Device != "" && r.Total == 0 {
				continue
			}
			if d == 1 {
				s.Previous = &r.Total
			}
			if r.Classified == 0 {
				continue
			}
			if d == 1 {
				s.PreviousMoving = &r.Moving
			}
			history = append(history, r.Moving)
			sum += float64(r.Moving)
			if r.Moving >= s.Moving {
				upper++
			}
		}
		if score {
			a.Hours += s.Total
		}
		if s.Classified == 0 {
			a.Series = append(a.Series, *s)
			continue
		}
		s.N = len(history)
		if s.N >= 7 {
			slices.Sort(history)
			mean := sum / float64(s.N)
			low, high := float64(history[(s.N-1)/10]), float64(history[(9*s.N-1)/10])
			p := (upper + 1) / float64(s.N+1)
			s.Forecast = &mean
			s.Low = &low
			s.High = &high
			s.P = &p
			if score {
				absErr += math.Abs(mean - float64(s.Moving))
				a.Cases++
			}
		}
		if score && s.PreviousMoving != nil {
			u, w := float64(s.Moving), float64(*s.PreviousMoving)
			n++
			dx, dy := u-x, w-y
			x += dx / n
			y += dy / n
			xx += dx * (u - x)
			yy += dy * (w - y)
			xy += dx * (w - y)
		}
		a.Series = append(a.Series, *s)
	}
	if a.Cases > 0 {
		m := absErr / float64(a.Cases)
		a.MAE = &m
	}
	a.Pairs = int(n)
	if den := math.Sqrt(xx * yy); den > 0 && n >= 3 {
		r := max(-1., min(1., xy/den))
		a.Correlation = &r
	}
	return a
}

func (s *Sample) add(movement string, count int) {
	s.Total += count
	if movement != "partial" {
		s.Classified += count
	}
	if movement == "local" || movement == "long" {
		s.Moving += count
	}
}
