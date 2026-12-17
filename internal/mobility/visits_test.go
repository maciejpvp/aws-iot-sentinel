package mobility

import (
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func history(t *testing.T, date string) *History {
	t.Helper()
	r := configs.BaselineMobility()
	loc, err := time.LoadLocation(r.Timezone)
	if err != nil {
		t.Fatal(err)
	}
	day, err := LocalDay(date, loc)
	if err != nil {
		t.Fatal(err)
	}
	h, err := NewHistory(day, r)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestLocalDay(t *testing.T) {
	for _, tc := range []struct {
		date              string
		hours, cutoffHour int
	}{
		{"2026-03-07", 24, 3}, {"2026-03-08", 23, 2}, {"2026-10-31", 24, 2}, {"2026-11-01", 25, 2},
	} {
		d := history(t, tc.date).day
		cutoff := time.UnixMilli(d.CutoffMS).In(d.Start.Location())
		if d.End.Sub(d.Start) != time.Duration(tc.hours)*time.Hour || cutoff.Hour() != tc.cutoffHour || cutoff.Minute() != 0 {
			t.Fatal(tc.date)
		}
		p := v1.CleanPosition{MeasuredMS: d.End.UnixMilli() - 1, AvailableMS: d.CutoffMS}
		if !d.IncludesHistory(p) {
			t.Fatal("excluded inclusive cutoff")
		}
		p.MeasuredMS++
		if d.IncludesHistory(p) {
			t.Fatal("included next midnight")
		}
		p.MeasuredMS--
		p.AvailableMS++
		if d.IncludesHistory(p) {
			t.Fatal("included late observation")
		}
	}
}

func observe(t *testing.T, h *History, ms int64, x float64) {
	t.Helper()
	if err := h.Observe(v1.CleanPosition{PhoneID: "p017", MeasuredMS: ms, AvailableMS: ms, XM: x, AccuracyM: 30}); err != nil {
		t.Fatal(err)
	}
}

func TestVisitBoundaries(t *testing.T) {
	h := history(t, "2026-03-02")
	start := h.day.Start.UnixMilli()
	add := func(seconds int64, x float64) { observe(t, h, start+seconds*1000, x) }
	add(0, 0)
	add(180, 0)
	add(299, 0)
	if len(h.Snapshot().Visits) != 0 {
		t.Fatal("short stop")
	}
	add(300, 0)
	add(360, 35)
	add(420, 36)
	add(600, 36)
	add(719, 0)
	add(720, 100)
	add(900, 100)
	add(1019, 100)
	before := h.Snapshot()
	if len(before.Visits) != 1 || !before.Visits[0].IsOpen || before.Visits[0].EndMS != nil || before.Visits[0].PlaceID != nil {
		t.Fatal("unconfirmed exit")
	}
	add(1020, 100)
	after := h.Snapshot()
	if len(after.Visits) != 2 || len(after.Exits) != 1 || after.Exits[0].Gap ||
		*after.Exits[0].ConfirmedMS != start+1_020_000 || after.Visits[0].VisitID != before.Visits[0].VisitID ||
		*after.Visits[0].EndMS != start+720_000 || after.Visits[0].Coverage != 8.0/12 ||
		!after.Visits[1].IsOpen || after.Visits[1].StartMS != start+720_000 || !before.Visits[0].IsOpen {
		t.Fatalf("wrong visit boundaries: %+v", after)
	}
}

func TestGapUsesOnlyVisibleReliablePoints(t *testing.T) {
	h := history(t, "2026-03-02")
	start := h.day.Start.UnixMilli()
	for _, s := range []int64{0, 120, 300} {
		observe(t, h, start+s*1000, 0)
	}
	for _, p := range []v1.CleanPosition{
		{PhoneID: "p017", MeasuredMS: start + 360_000, AvailableMS: start + 360_000, AccuracyM: 30.01},
		{PhoneID: "p017", MeasuredMS: start + 420_000, AvailableMS: h.day.CutoffMS + 1, AccuracyM: 5},
	} {
		if err := h.Observe(p); err != nil {
			t.Fatal(err)
		}
	}
	observe(t, h, start+480_001, 90)
	out := h.Snapshot()
	if len(out.Visits) != 1 || *out.Visits[0].EndMS != start+300_000 || out.Visits[0].Coverage != 2.0/5 ||
		len(out.Exits) != 1 || !out.Exits[0].Gap || out.Exits[0].ConfirmedMS != nil ||
		*out.Exits[0].LowerMS != start+300_000 || *out.Exits[0].UpperMS != start+480_001 {
		t.Fatalf("wrong gap: %+v", out)
	}
	if h.Observe(v1.CleanPosition{PhoneID: "p017", MeasuredMS: start, AvailableMS: start, AccuracyM: 10}) == nil {
		t.Fatal("accepted out-of-order input")
	}
}

func TestStopRadiusNearestRank(t *testing.T) {
	for _, tc := range []struct {
		x    float64
		want int
	}{{35, 1}, {35.01, 0}} {
		h := history(t, "2026-03-02")
		for i, x := range []float64{0, 0, 500, 0, 0, tc.x, 0, 0, 0, 0, 0} {
			observe(t, h, h.day.Start.UnixMilli()+int64(i)*30_000, x)
		}
		got := h.Snapshot().Visits
		if len(got) != tc.want || len(got) > 0 && (got[0].XM != 0 || got[0].RadiusP90M != 35) {
			t.Fatal("wrong p90 boundary")
		}
	}
}

func TestPlaceHistory(t *testing.T) {
	h := history(t, "2026-03-03")
	start := h.day.Start.AddDate(0, 0, -2).UnixMilli()
	visit := func(offset int64, x float64) {
		for _, s := range []int64{0, 150, 300, 481} {
			observe(t, h, start+offset+s*1000, x)
		}
	}
	visit(0, 0)
	visit(3_600_000, 50)
	first := h.Snapshot()
	if len(first.Places) != 1 || first.Places[0].VisitDays != 1 || first.Places[0].XM != 25 {
		t.Fatal("wrong place median or day count")
	}
	visit(86_400_000, 0)
	if IsRecurring(h.Snapshot().Places[0], h.rules) {
		t.Fatal("three visits on only two days")
	}
	visit(2*86_400_000, 0)
	visit(2*86_400_000+3_600_000, 50.01)
	got := h.Snapshot()
	if len(got.Places) != 2 || got.Places[0].PlaceID != "M1" || got.Places[0].XM != 0 ||
		got.Places[0].DwellS != 1200 || got.Places[0].VisitDays != 3 || !IsRecurring(got.Places[0], h.rules) ||
		first.Places[0].VisitDays != 1 || first.Places[0].XM != 25 {
		t.Fatal("unexpected place history")
	}
}

func TestPendingExitAtMidnight(t *testing.T) {
	h := history(t, "2026-03-02")
	start := h.day.End.UnixMilli() - 480_000
	for ms := start; ms < start+300_000; ms += 15_000 {
		observe(t, h, ms, 0)
	}
	// The final sample of the detection window is already outside.
	observe(t, h, start+300_000, 100)
	observe(t, h, start+420_000, 100)
	midnight := h.Snapshot()
	if len(midnight.Visits) != 1 || !midnight.Visits[0].IsOpen || len(midnight.Exits) != 0 {
		t.Fatal("closed at midnight")
	}
	observe(t, h, start+600_000, 100)
	if !h.Snapshot().Visits[0].IsOpen {
		t.Fatal("future data confirmed an earlier exit")
	}

	next := history(t, "2026-03-03")
	for ms := start; ms < start+300_000; ms += 15_000 {
		observe(t, next, ms, 0)
	}
	for _, s := range []int64{300, 420, 600} {
		observe(t, next, start+s*1000, 100)
	}
	got := next.Snapshot()
	if len(got.Visits) != 2 || got.Visits[0].VisitID != midnight.Visits[0].VisitID ||
		got.Visits[0].EndMS == nil || *got.Visits[0].EndMS != start+300_000 || got.Places[0].VisitDays != 1 {
		t.Fatal("lost the original exit time")
	}
}

func TestPlaceChoice(t *testing.T) {
	for _, tc := range []struct {
		x  float64
		id string
	}{{40, "M1"}, {41, "M2"}} {
		h := history(t, "2026-03-02")
		for i, x := range []float64{0, 80, tc.x} {
			start := h.day.Start.UnixMilli() + int64(i)*3_600_000
			for _, s := range []int64{0, 150, 300, 481} {
				observe(t, h, start+s*1000, x)
			}
		}
		got := h.Snapshot()
		if len(got.Places) != 2 || *got.Visits[2].PlaceID != tc.id {
			t.Fatal("wrong nearest place or unstable tie")
		}
	}
}
