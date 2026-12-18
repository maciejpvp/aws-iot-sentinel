package population

import "math"

var Regions = []Region{
	{"Chelsea", -74.0013, 40.7461},
	{"Hell’s Kitchen", -73.9939, 40.7635},
	{"Midtown", -73.981, 40.755},
	{"Hudson Yards", -74.0024, 40.7548},
	{"Flatiron", -73.9895, 40.7396},
	{"Gramercy", -73.9823, 40.736},
	{"Kips Bay", -73.9784, 40.7412},
	{"Murray Hill", -73.9759, 40.748},
	{"Greenwich Village", -73.9997, 40.7315},
	{"East Village", -73.9843, 40.7268},
	{"Upper East Side", -73.9608, 40.7695},
	{"Long Island City", -73.949, 40.7479},
	{"Turtle Bay", -73.968, 40.755},
	{"West Village", -74.0058, 40.7351},
	{"Central Park", -73.974, 40.7732},
	{"Times Square", -73.9851, 40.7581},
	{"Grand Central", -73.9772, 40.7527},
	{"Bryant Park", -73.9836, 40.7536},
	{"Penn Station", -73.9935, 40.7506},
	{"Union Square", -73.9904, 40.7359},
	{"NoMad", -73.9879, 40.746},
	{"SoHo", -74.001, 40.723},
	{"Garment District", -73.99, 40.7539},
	{"Columbus Circle", -73.982, 40.7681},
}

func (l Location) Region() string {
	best := math.Inf(1)
	name := ""
	for _, r := range Regions {
		d := math.Hypot((float64(l.X)+.5)*Side-(r.Lon+73.99)*84460, (float64(l.Y)+.5)*Side-(r.Lat-40.75)*111050)
		if d < best {
			best, name = d, r.Name
		}
	}
	return name
}
