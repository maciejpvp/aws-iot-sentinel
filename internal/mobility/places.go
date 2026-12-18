package mobility

import (
	"fmt"
	"math"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type cluster struct {
	place    v1.Place
	centers  []point
	lastDate int32
}

// Assign only closed, chronological visits. Equal distances favor the older group.
func (t *track) assign(v v1.Visit, limit float64, loc *time.Location) string {
	var best *cluster
	for _, c := range t.places {
		d := math.Hypot(c.place.XM-v.XM, c.place.YM-v.YM)
		if d <= limit && (best == nil || d < limit) {
			best = c
			limit = d
		}
	}
	if best == nil {
		best = &cluster{place: v1.Place{PhoneID: t.phone, PlaceID: fmt.Sprintf("M%d", len(t.places)+1), FirstSeenMS: v.StartMS}}
		t.places = append(t.places, best)
	}
	p := &best.place
	best.centers = append(best.centers, point{x: v.XM, y: v.YM})
	p.XM, p.YM, p.RadiusP90M = center(best.centers)
	p.LastSeenMS = *v.EndMS
	best.lastDate = AccumulateVisit(p, v.StartMS, *v.EndMS, best.lastDate, loc)
	return p.PlaceID
}

// AccumulateVisit counts time and distinct local days for ordered, closed visits.
func AccumulateVisit(p *v1.Place, start, end int64, lastDate int32, loc *time.Location) int32 {
	p.DwellS += float64(end-start) / 1000

	// Visits never overlap, so only the last calendar day can have been counted before.
	first := calendarDate(time.UnixMilli(start).In(loc))
	last := calendarDate(time.UnixMilli(end - 1).In(loc))
	if p.VisitDays > 0 && first == lastDate {
		first++
	}
	p.VisitDays += int64(last - first + 1)
	return last
}

// IsRecurring is derived from the snapshot without changing a temporary place ID.
func IsRecurring(p v1.Place, r configs.MobilityRules) bool { return p.VisitDays >= r.MinPlaceDays }
