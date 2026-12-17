package mobility

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

// History belongs to one run, release and cutoff. Feed Clean partitions in UTC order.
// Different phones may be interleaved. Never use Clean.gap_s after filtering.
type History struct {
	day    Day
	rules  configs.MobilityRules
	phones map[string]*track
}

type track struct {
	phone  string
	last   int64
	window []point
	active *stop
	closed []v1.Visit
	exits  []Exit
	places []*cluster
}

// Exit distinguishes the observation boundary from a confirmed departure.
// A gap without an outside observation provides no upper bound.
type Exit struct {
	VisitID          string
	ConfirmedMS      *int64
	Gap              bool
	LowerMS, UpperMS *int64
}

type Snapshot struct {
	Visits []v1.Visit
	Places []v1.Place
	Exits  []Exit
}

func NewHistory(day Day, r configs.MobilityRules) (*History, error) {
	if !day.Start.Before(day.End) || day.End.UnixMilli() > day.CutoffMS ||
		day.Start.Location().String() != r.Timezone || r.MaxGapMS <= 0 || r.MinStopMS <= 0 || r.ConfirmExitMS <= 0 ||
		!positive(r.StopRadiusM) || !positive(r.PlaceRadiusM) || !positive(r.MaxAccuracyM) || r.MinPlaceDays < 1 {
		return nil, errors.New("invalid mobility window or rules")
	}
	return &History{day: day, rules: r, phones: make(map[string]*track)}, nil
}

func positive(v float64) bool { return v > 0 && !math.IsInf(v, 0) }

func (h *History) Visible(row v1.CleanPosition) bool {
	return h.day.IncludesHistory(row) && row.AccuracyM <= h.rules.MaxAccuracyM
}

func (h *History) Observe(row v1.CleanPosition) error {
	if !h.day.IncludesHistory(row) {
		return nil
	}
	if row.PhoneID == "" || row.MeasuredMS <= 0 || row.AvailableMS <= 0 || !positive(row.AccuracyM) ||
		math.IsNaN(row.XM) || math.IsNaN(row.YM) || math.IsInf(row.XM, 0) || math.IsInf(row.YM, 0) {
		return errors.New("invalid Clean observation")
	}
	if !h.Visible(row) {
		return nil
	}
	t := h.phones[row.PhoneID]
	if t == nil {
		t = &track{phone: row.PhoneID}
		h.phones[row.PhoneID] = t
	}
	if row.MeasuredMS <= t.last {
		return errors.New("expected unique chronological observations per phone")
	}
	p := point{row.MeasuredMS, row.XM, row.YM}
	if t.last != 0 && p.ms-t.last > h.rules.MaxGapMS {
		if t.active != nil {
			exit := Exit{Gap: true}
			if len(t.active.outside) > 0 {
				exit.LowerMS = new(t.active.lastInside)
				exit.UpperMS = new(t.active.outside[0].ms)
				for _, q := range t.active.outside {
					t.active.record(q)
				}
			} else if t.active.distance(p) > h.rules.StopRadiusM {
				exit.LowerMS = new(t.last)
				exit.UpperMS = new(p.ms)
			}
			t.finish(t.last, exit, h)
		}
		t.window = nil
	}
	t.last = p.ms
	t.advance(p, h)
	return nil
}

func (t *track) advance(p point, h *History) {
	if t.active == nil {
		t.search(p, h.rules)
		return
	}

	s := t.active
	if s.distance(p) <= h.rules.StopRadiusM {
		for _, q := range s.outside {
			s.record(q)
		}
		s.outside = s.outside[:0]
		s.lastInside = p.ms
		s.record(p)
		return
	}
	s.outside = append(s.outside, p)
	first := s.outside[0].ms
	if p.ms-first >= h.rules.ConfirmExitMS {
		t.finish(first, Exit{ConfirmedMS: new(p.ms)}, h)
		// The confirmation interval can already be the beginning of the next visit.
		for _, q := range s.outside {
			t.advance(q, h)
		}
	}
}

// Keep the shortest trailing window spanning at least MinStopMS.
func (t *track) search(p point, r configs.MobilityRules) {
	t.window = append(t.window, p)
	for len(t.window) > 1 && p.ms-t.window[1].ms >= r.MinStopMS {
		t.window = t.window[1:]
	}
	if p.ms-t.window[0].ms < r.MinStopMS {
		return
	}
	x, y, radius := center(t.window)
	if radius > r.StopRadiusM {
		return
	}
	start := t.window[0].ms
	s := &stop{visit: v1.Visit{PhoneID: t.phone, VisitID: fmt.Sprintf("V%s-%d", t.phone, start), StartMS: start,
		XM: x, YM: y, RadiusP90M: radius}}
	// A tolerated outlier at the end may be the first point of a real exit.
	n := len(t.window)
	for n > 0 && s.distance(t.window[n-1]) > r.StopRadiusM {
		n--
	}
	if n < len(t.window) && t.window[n].ms-start < r.MinStopMS {
		// Backdating a confirmed exit would make this visit shorter than the minimum.
		return
	}
	s.lastInside = t.window[n-1].ms
	s.outside = append(s.outside, t.window[n:]...)
	for _, q := range t.window[:n] {
		s.record(q)
	}
	t.active = s
	t.window = nil
}

type stop struct {
	visit                      v1.Visit
	lastInside                 int64
	outside                    []point
	minutes, firstInLastMinute int64
}

func (s *stop) distance(p point) float64 { return math.Hypot(p.x-s.visit.XM, p.y-s.visit.YM) }

const minuteMS = 60_000

func (s *stop) record(p point) {
	minute := p.ms / minuteMS
	if s.minutes == 0 || minute != s.firstInLastMinute/minuteMS {
		s.minutes++
		s.firstInLastMinute = p.ms
	}
}

func (s stop) coverage(end int64) float64 {
	// Minutes intersecting [start,end). Do not count a sample at the exclusive end.
	last := (end - 1) / minuteMS
	if s.firstInLastMinute >= end {
		s.minutes--
	}
	return float64(s.minutes) / float64(last-s.visit.StartMS/minuteMS+1)
}

func (t *track) finish(end int64, exit Exit, h *History) {
	s := t.active
	v := s.visit
	v.EndMS = &end
	v.Coverage = s.coverage(end)
	v.PlaceID = new(t.assign(v, h.rules.PlaceRadiusM, h.day.Start.Location()))
	t.closed = append(t.closed, v)
	exit.VisitID = v.VisitID
	t.exits = append(t.exits, exit)
	t.active = nil
}

// Snapshot does not close an active visit or confirm a pending exit at midnight.
func (h *History) Snapshot() Snapshot {
	var out Snapshot
	for _, phone := range slices.Sorted(maps.Keys(h.phones)) {
		t := h.phones[phone]
		out.Visits = append(out.Visits, t.closed...)
		out.Exits = append(out.Exits, t.exits...)
		if t.active != nil {
			s := *t.active
			for _, p := range s.outside {
				s.record(p)
			}
			v := s.visit
			v.IsOpen = true
			v.Coverage = s.coverage(t.last + 1)
			out.Visits = append(out.Visits, v)
		}
		for _, c := range t.places {
			place := c.place
			place.AsOfDate = calendarDate(h.day.Start)
			out.Places = append(out.Places, place)
		}
	}
	return out
}
