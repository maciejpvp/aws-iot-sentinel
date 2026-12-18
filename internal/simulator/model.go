// Package simulator emits fictional source observations. Plans exist only in memory.
package simulator

import (
	"fmt"
	"math"
	"math/rand/v2"
	"strings"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type phone struct {
	id               string
	next, off, until int64
	rate             float64
	rng              *rand.Rand
}
type resident struct {
	role                   string
	home                   *node
	job, favorite          *tree
	rng                    *rand.Rand
	active, speed          float64
	shift, change, arrival int
	devices                []*phone
	plan, evening          outing
}
type outing struct {
	target       *tree
	depart, back int64
	speed        float64
}

func (p *resident) position(ms int64) (point, bool) {
	o := p.plan
	if p.evening.target != nil && ms >= p.evening.depart {
		o = p.evening
	}
	if o.target == nil || ms <= o.depart {
		return p.home.point, false
	}
	n := p.home
	length := o.target.meters[n]
	d := min(float64(ms-o.depart)*o.speed/1000, length) - float64(max(ms-o.back, 0))*o.speed/1000
	if d <= 0 {
		return n.point, false
	}
	if d == length {
		return o.target.end.point, false
	}
	left := length - d
	for next := o.target.next[n]; next != nil; next = o.target.next[n] {
		if left >= o.target.meters[next] {
			return n.mix(next.point, (o.target.meters[n]-left)/(o.target.meters[n]-o.target.meters[next])), d < length
		}
		n = next
	}
	return n.point, false
}
func pick[T any](r *rand.Rand, items []T) T { return items[r.IntN(len(items))] }
func (c city) population(cfg Config) ([]resident, []v1.Device) {
	people := make([]resident, cfg.People)
	var registry []v1.Device
	names := strings.Fields("Mira Kai Jan Mika Leo Ada Iris Jules Ari Emil Olive Alex Ren Rosa Luca Noa Asha Sam Sasha Ida Max Anya Finn Dara Elif Hana Akira Omar Maya Lena Amir Sofia Kofi Tara Nina Yara Hugo Mateo Zofia Nadia Oscar Tomas Joao Ewa Amina Mila Kiran Kenji An Zara Otto")
	family := strings.Fields("Nowak Cruz Kato Park Neri Kovac Shah Martin Klein Costa Chen Singh Kim Silva Bello Ortiz Patel Meyer Ali Vale Reed Lin Roy Berg")
	nations := strings.Fields("US US US US PL CA BR JP DE MX FR CN IN KR GB NG IT EG TR AR GH IE")
	roles := strings.Fields("student office office office office remote shift shift retired tourist unemployed remote")
	for i := range people {
		r := rand.New(rand.NewPCG(cfg.Seed, uint64(i+1)))
		role := pick(r, roles)
		age := 24 + r.IntN(42)
		site := "Biuro"
		switch role {
		case "student":
			age = 18 + r.IntN(12)
			site = "campus"
		case "retired":
			age = 64 + r.IntN(26)
			site = "Park"
		case "shift":
			site = pick(r, []string{"hub", "Gastronomia", "Handel i usługi"})
		case "tourist":
			age = 18 + r.IntN(59)
			site = "hub"
		}
		owner := v1.Person{
			ID: fmt.Sprintf("s%06d", i+1), FirstName: pick(r, names), LastName: pick(r, family),
			Age: age, Nationality: pick(r, nations), Occupation: role,
		}
		p := resident{
			role: role, rng: r, home: pick(r, c.homes), job: pick(r, c.targets[site]), favorite: pick(r, c.targets["Park"]),
			active: .25 + .7*r.Float64(), speed: 1.15 + 4*r.Float64(), shift: r.IntN(105) - 45,
			change: 24 + r.IntN(45), arrival: r.IntN(max(1, cfg.Days-4)),
		}
		count := 1
		if r.Float64() < .12 {
			count++
		}
		for j := range count {
			id := fmt.Sprintf("p%03d", i+1)
			if j > 0 {
				id += "b"
			}
			registry = append(registry, v1.Device{ID: id, Owner: owner})
			rate := 1 + cfg.Spread*(pick(r, []float64{.65, 1, 1, 1.3})-1)
			p.devices = append(p.devices, &phone{id: id, rate: rate, rng: rand.New(rand.NewPCG(cfg.Seed^0xf00d, uint64(2*i+j)))})
		}
		people[i] = p
	}
	return people, registry
}
func (p *resident) schedule(c city, date time.Time, day int, rain bool) {
	r := p.rng
	weekend := date.Weekday() == time.Saturday || date.Weekday() == time.Sunday
	start, back := 480+p.shift+r.IntN(31)-15, 1020+p.shift+r.IntN(60)
	target := p.job
	work := !weekend && r.Float64() > .06
	switch p.role {
	case "student":
		start += r.IntN(160)
		back -= r.IntN(150)
		work = work && r.Float64() < .85
	case "shift":
		work = (day+p.change)%7 < 5
		start = 60 + p.shift + r.IntN(30)
		if (day+p.change)/7%2 == 0 {
			start += 720
		}
		back = start + 470
	case "office":
		if day > p.change && date.Weekday() == time.Friday {
			work = false
		}
	case "remote":
		work = work && r.Float64() < .14
	default:
		work = false
	}
	if !work {
		chance := p.active
		if weekend {
			chance += .21
		}
		if rain {
			chance *= .58
		}
		if p.role == "tourist" {
			chance = .98
		}
		target = nil
		if r.Float64() < chance {
			start = 570 + r.IntN(480)
			if p.role == "retired" {
				start -= 90
			}
			if p.role == "remote" && !weekend {
				start = 1030 + r.IntN(110)
			}
			back = start + 70 + r.IntN(155)
			summer := math.Cos(float64(date.YearDay()-190) * 2 * math.Pi / 365)
			target = pick(r, c.targets[pick(r, []string{"Gastronomia", "Handel i usługi", "hub"})])
			if !rain && r.Float64() < .42+.25*summer {
				target = p.favorite
			}
		}
	}
	if day%29 == 5 && r.Float64() < .48 {
		target = c.targets["event"][0]
		start = 820 + r.IntN(25)
		back = 960 + r.IntN(25)
	}
	p.plan, p.evening = outing{}, outing{}
	if target == nil {
		return
	}
	at := func(m int) int64 {
		return time.Date(date.Year(), date.Month(), date.Day(), m/60, m%60, 0, 0, date.Location()).UnixMilli()
	}
	speed := p.speed
	if rain {
		speed *= .83
	}
	depart := at(start)
	// Leave enough time for both legs even on a short local day.
	end := date.AddDate(0, 0, 1).UnixMilli()
	speed = max(speed, target.meters[p.home]*2000/float64(end-depart-900000))
	duration := int64(math.Ceil(target.meters[p.home] * 1000 / speed))
	p.plan = outing{target, depart, min(end-duration, max(at(back), depart+duration+600000)), speed}
	// A second outing can start only after the person returns home.
	if !rain && p.plan.back+duration < at(1190) && r.Float64() < p.active*.45 {
		dinner := pick(r, c.targets["Gastronomia"])
		leave := at(1200 + r.IntN(35))
		leg := int64(dinner.meters[p.home] * 1000 / speed)
		if leave+2*leg+3600000 < end {
			p.evening = outing{dinner, leave, leave + leg + 3600000, speed}
		}
	}
}
