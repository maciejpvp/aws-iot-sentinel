import { TimeBars, hourLabel } from '../components/TimeBars'
import { Combobox } from '../components/ui/Combobox'
import { useMemo } from 'react'
import { MapPinned, Route } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import { date, hour, hours, iso, localMinute, number, pct, time } from '../lib/release'
import { placeName } from '../lib/places'
import { matchingTrips, routeFilter, sameRoute, tripSummary, type Trip } from '../lib/trips'
import { reviewFor } from '../lib/selection'
import { Help } from '../components/Help'
import { Sections } from '../components/Sections'
import { Button } from '../components/ui/button'
import { Card } from './ActivityView'

type Props = { d: Dashboard }
function endpoints(d: Dashboard, from: string, to: string) {
  const p = d.phone!.profile
  return placeName(p, from) + ' → ' + placeName(p, to)
}

export function TripMapControls({ d }: Props) {
  const { events: e } = d.phone!
  const filter = d.tripFilter
  const repeats = e.recurring
  const single = filter && 'trip' in filter
  const idx = single
    ? e.trips.findIndex((t) => t.from_visit_id === filter.trip)
    : repeats.findIndex((r) => sameRoute(r, filter))
  function select(index: number, one: boolean) {
    d.showTrips(one ? { trip: e.trips[index].from_visit_id } : routeFilter(repeats[index]))
  }
  const visible = d.tripLines?.filter((line) => line.length).length
  if (d.review) return null
  return (
    <>
      <div className="trip-controls">
        <Sections
          label="Zakres trasy"
          items={['Cała historia', 'Jeden przejazd', 'Powtarzalna trasa']}
          value={!filter ? 'Cała historia' : single ? 'Jeden przejazd' : 'Powtarzalna trasa'}
          change={(item) => {
            if (item === 'Cała historia') return d.showTrips()
            const one = item === 'Jeden przejazd'
            const first = one
              ? e.trips.findIndex(
                  (t) =>
                    filter &&
                    'origin' in filter &&
                    t.origin === filter.origin &&
                    t.destination === filter.destination &&
                    t.start_ms >= hours[d.lo],
                )
              : repeats.findIndex(
                  (r) =>
                    single &&
                    r.Origin === e.trips[idx]?.origin &&
                    r.Destination === e.trips[idx]?.destination,
                )
            if ((one && !e.trips.length) || (!one && !repeats.length)) return
            select(Math.max(0, first), one)
          }}
          disabled={(item) =>
            item === 'Jeden przejazd' ? !e.trips.length : item === 'Powtarzalna trasa' && !repeats.length
          }
        />
        {filter && (
          <Combobox
            className="scope"
            value={idx}
            aria-label="Trasa na mapie"
            onValueChange={(next) => select(+next, !!single)}
            options={[
              ...(idx < 0 ? [{ value: -1, label: 'Poza zakresem', disabled: true }] : []),
              ...(single
                ? e.trips.map((t, value) => ({
                    value,
                    label:
                      date(t.start_ms) +
                      ' · ' +
                      time(t.start_ms) +
                      ' · ' +
                      endpoints(d, t.origin, t.destination),
                  }))
                : repeats.map((r, value) => ({
                    value,
                    label: endpoints(d, r.Origin, r.Destination) + ' · ' + r.Trips + ' ×',
                  }))),
            ]}
          />
        )}
        {filter && (
          <button
            className="jump"
            onClick={() => {
              d.navigate('people')
              d.showSection(single ? 'Przejazdy' : 'Powtarzalne trasy')
              if (!single) d.setDirection(filter)
            }}
          >
            Do analizy
          </button>
        )}
      </div>
      {filter && (
        <div className="subtle text-xs py-2 flex flex-wrap items-center gap-x-4 gap-y-1" role="status">
          {visible ? (
            <>
              <span>
                Przejazdy z GPS · {visible} z {d.tripLines!.length}
              </span>
              <span>
                <span style={{ color: 'var(--mobility)' }}>●</span> Pierwszy pomiar
              </span>
              <span>
                <span style={{ color: 'var(--deviation)' }}>■</span> Ostatni pomiar
              </span>
              <span>Tylko próbki z zakresu</span>
            </>
          ) : (
            'Brak pomiarów dla tego wyboru w zakresie. Wybierz inny przejazd lub zakres.'
          )}
        </div>
      )}
    </>
  )
}

export function EvidenceButton({ d, trip }: { d: Dashboard; trip: Trip }) {
  const phone = d.phone!
  const item = phone.evidence.find((v) => v.source_id === trip.from_visit_id)
  const review = item && reviewFor(item, phone.points)
  return (
    review && (
      <Button
        size="sm"
        variant="ghost"
        className="text-primary"
        title="Dowody wyjścia"
        onClick={() => d.sample(review)}
      >
        GPS
      </Button>
    )
  )
}

function Summary({ trips, repeat }: { trips: Trip[]; repeat: boolean }) {
  const s = tripSummary(trips, localMinute)
  const metrics = repeat
    ? [
        ['Średni wyjazd', s.departure],
        ['Średni czas', number(s.duration, 1) + ' min'],
        ['Średni przyjazd', s.arrival],
        ['Średni dystans', number(s.distance, 2) + ' km'],
      ]
    : [
        ['Przejazdy', number(s.count)],
        ['Łączny dystans', number(s.km, 1) + ' km'],
        ['Średni czas', number(s.duration, 1) + ' min'],
        ['Średni dystans', number(s.distance, 2) + ' km'],
      ]
  return (
    <section className="trip-stats">
      {metrics.map(([label, value]) => (
        <div key={label}>
          <span className="subtle">{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
      <Help name="średnie przejazdów">
        Każdy przejazd ma taką samą wagę. Godziny liczymy na zegarze 24-godzinnym czasu lokalnego z
        uwzględnieniem północy. Kreska oznacza brak jednoznacznej średniej. Wyjazd to początek przejazdu. Czas
        wynika z różnicy końca i początku. Dystans pomija luki GPS powyżej 180 s.
      </Help>
    </section>
  )
}

function Departures({ d, trips }: Props & { trips: Trip[] }) {
  const mode = d.query.get('clock') === 'arrivals' ? 'Przyjazdy' : 'Wyjazdy'
  const bins = Array.from({ length: 24 }, () => ({ value: 0, minutes: 0 }))
  for (const trip of trips) {
    const bin = bins[Math.floor(localMinute(mode === 'Wyjazdy' ? trip.start_ms : trip.end_ms) / 60)]
    bin.value++
    bin.minutes += (trip.end_ms - trip.start_ms) / 60000
  }
  return (
    <Card
      title="Pory dnia"
      action={
        <Sections
          label="Godziny przejazdów"
          items={['Wyjazdy', 'Przyjazdy']}
          value={mode}
          change={(value) => d.update({ clock: value === 'Przyjazdy' ? 'arrivals' : undefined })}
        />
      }
      help="Słupki pokazują liczbę rozpoczętych lub zakończonych przejazdów według godziny lokalnej w Nowym Jorku."
    >
      <TimeBars
        key={mode}
        counts
        name={mode}
        bars={bins.map(({ value, minutes }, i) => ({
          label: hourLabel(i),
          value,
          tick: i % 3 === 0 ? String(i) : '',
          detail:
            value +
            ' z ' +
            trips.length +
            ' (' +
            pct(value / trips.length) +
            ')' +
            (value ? ' · śr. czas jazdy ' + number(minutes / value, 1) + ' min' : ''),
        }))}
      />
    </Card>
  )
}

function Repeats({ d }: { d: Dashboard }) {
  const rows = d.phone!.events.recurring
  return (
    <Card
      title="Powtarzalne trasy"
      icon={Route}
      help="Każdy kierunek liczymy osobno. Wyjazdy między tymi samymi miejscami muszą wystąpić w co najmniej dwóch różnych dniach wybranego okresu."
    >
      {rows.map((r, i) => (
        <button
          key={i}
          className="route-choice"
          onClick={() => {
            d.setDirection(routeFilter(r))
            d.showSection('Powtarzalne trasy')
          }}
        >
          <span>{endpoints(d, r.Origin, r.Destination)}</span>
          <b>{r.Trips} ×</b>
          <span className="subtle">{r.Days} dni</span>
        </button>
      ))}
      {!rows.length && <p className="subtle">Brak powtórzeń w różnych dniach. Spróbuj wydłużyć okres.</p>}
    </Card>
  )
}

export function Trips({ d }: Props) {
  const { events: e } = d.phone!
  const summary = d.section === 'Podsumowanie'
  const repeat = d.section === 'Powtarzalne trasy'
  const index = Math.max(
    0,
    e.recurring.findIndex((r) => sameRoute(r, d.direction)),
  )
  const r = repeat ? e.recurring[index] : undefined
  const trips = useMemo(
    () => (r ? matchingTrips(e, routeFilter(r), hours[d.lo], hours[d.hi] + hour) : e.trips),
    [e, r, d.lo, d.hi],
  )
  if (repeat && !r) return <Repeats d={d} />
  if (!trips.length) return <p className="subtle">Brak przejazdów telefonu w tym okresie.</p>
  return (
    <>
      {r && (
        <div className="trip-controls">
          <Combobox
            className="scope"
            aria-label="Kierunek trasy"
            value={index}
            onValueChange={(next) => d.setDirection(routeFilter(e.recurring[+next]))}
            options={e.recurring.map((a, value) => ({
              value,
              label: endpoints(d, a.Origin, a.Destination) + ' · ' + a.Trips + ' ×',
            }))}
          />
          <span className="subtle">
            {r.Trips} przejazdów · {r.Days} dni
          </span>
          <Button size="sm" onClick={() => d.showTrips(routeFilter(r))}>
            <MapPinned />
            Pokaż trasę na mapie
          </Button>
        </div>
      )}
      <Summary trips={trips} repeat={repeat} />
      {summary ? (
        <div className="duo">
          <Departures d={d} trips={trips} />
          <Repeats d={d} />
        </div>
      ) : (
        <TripTable d={d} trips={trips} repeat={repeat} />
      )}
    </>
  )
}

function TripTable({ d, trips, repeat }: Props & { trips: Trip[]; repeat: boolean }) {
  const { tripPage: page, setTripPage: setPage, tripMetric: metric } = d
  const count = 8
  const last = Math.ceil(trips.length / count) - 1
  const active = Math.min(page, last)
  const value = (t: Trip) => (metric === 'Czas' ? t.end_ms - t.start_ms : t.distance_m)
  const peak = Math.max(1, ...trips.map(value))
  const mean = trips.reduce((sum, t) => sum + value(t), 0) / trips.length
  return (
    <Card
      title={repeat ? 'Przejazdy według dnia' : 'Przejazdy · ' + trips.length}
      action={
        <Sections
          label="Miara na wykresie"
          items={['Czas', 'Dystans']}
          value={metric}
          change={d.setTripMetric}
        />
      }
      help="Słupki pokazują czas lub dystans. Pionowa kreska oznacza średnią dla wszystkich wierszy. Mapa pokazuje wybrany przejazd w zakresie GPS. Przycisk GPS otwiera okno dowodu wyjścia."
    >
      <p className="subtle text-xs mb-2">
        {repeat ? 'Wyjazdy w okresie' : 'Całe przejazdy przecinające okres'} · Nowy Jork · kreska oznacza{' '}
        {metric === 'Czas' ? 'średni czas' : 'średni dystans'}
      </p>
      <div className="journeys">
        {trips.slice(active * count, (active + 1) * count).map((t) => {
          const duration = t.end_ms - t.start_ms
          return (
            <div key={t.from_visit_id}>
              <div className="min-w-0">
                <b>
                  {date(t.start_ms)} · {time(t.start_ms)} →{' '}
                  {iso(t.start_ms) !== iso(t.end_ms) && date(t.end_ms) + ' '}
                  {time(t.end_ms)}
                </b>
                {!repeat && <span className="block subtle">{endpoints(d, t.origin, t.destination)}</span>}
              </div>
              <div className="journey-bar" aria-hidden>
                <span style={{ width: (100 * value(t)) / peak + '%' }} />
                <i style={{ left: (100 * mean) / peak + '%' }} />
              </div>
              <div className="text-right">
                <b>
                  {metric === 'Czas'
                    ? number(duration / 60000, 1) + ' min'
                    : number(t.distance_m / 1000, 2) + ' km'}
                </b>
                <span className="block subtle">
                  {metric !== 'Czas'
                    ? number(duration / 60000, 1) + ' min'
                    : number(t.distance_m / 1000, 2) + ' km'}
                </span>
              </div>
              <div className="flex items-center justify-start">
                <Button size="sm" variant="outline" onClick={() => d.showTrips({ trip: t.from_visit_id })}>
                  Mapa
                </Button>
                <EvidenceButton d={d} trip={t} />
              </div>
            </div>
          )
        })}
      </div>
      {last > 0 && (
        <div className="between pt-2">
          <Button size="sm" variant="ghost" disabled={!active} onClick={() => setPage(active - 1)}>
            Poprzednia
          </Button>
          <span className="subtle">
            {active + 1} / {last + 1}
          </span>
          <Button size="sm" variant="ghost" disabled={active === last} onClick={() => setPage(active + 1)}>
            Następna
          </Button>
        </div>
      )}
    </Card>
  )
}
