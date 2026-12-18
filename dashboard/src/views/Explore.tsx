import { useMemo, useState } from 'react'
import { Smartphone, ArrowRight, Pin } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import {
  categories,
  cohorts,
  phones,
  number,
  time,
  date,
  pct,
  workspace,
  overview,
  manifest,
  placeName,
  placeLabel,
  coords,
  meters,
  hours,
  places,
} from '../lib/release'
import { center } from '../lib/map'
import { compareHours, activityByHour, sharedMovement } from '../lib/windows'
import { Row, Stat } from '../components/Details'
import { label } from '../components/Relations'
import { Card, Jump, Regions, Locations, Metrics, Movement, Forecast, Ages, Flows } from './ActivityView'
import { Input } from '../components/ui/input'
type Props = { d: Dashboard }
function People({ d }: Props) {
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(false)
  const ids = new Map<string, number>()
  for (const dist of current ? [d.dist] : d.data.Distribution.slice(d.lo, d.hi + 1))
    for (const id of Object.keys(dist.Movement)) ids.set(id, (ids.get(id) ?? 0) + 1)
  const members = phones
    .filter(
      ({ id, owner: o }) =>
        ids.has(id) &&
        [id, o.id, o.firstName, o.lastName, o.nationality, occupations[o.occupation ?? '']].join(' ').toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => ids.get(b.id)! - ids.get(a.id)!)
  return (
    <Card
      title={`Osoby · ${new Set(members.map((p) => p.owner.id ?? p.id)).size} / telefony · ${members.length}`}
      action={
        <button className="jump" onClick={() => setCurrent(!current)}>
          {current ? 'Cały okres' : 'Tylko ' + time(d.sampleNow.HourMS)}
        </button>
      }
    >
      <Input
        placeholder="Nazwisko, kraj, zajęcie lub telefon…"
        aria-label="Filtr osób"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {members.map(({ owner: o, id }, i) => (
        <Row
          key={id}
          title={o.firstName + ' ' + o.lastName}
          sub={id + ' · ' + o.age + ' lat · ' + o.nationality}
          value={current ? categories[d.dist.Movement[id]].label : ids.get(id) + ' godz. z GPS'}
          onClick={() => d.selectPhone(members[i])}
        />
      ))}
      {!members.length && <p className="subtle py-3">Brak osób spełniających kryteria.</p>}
    </Card>
  )
}
const weekday = hours.map(
  new Intl.DateTimeFormat('pl-PL', { timeZone: workspace.timezone, weekday: 'short' }).format,
)
export function Rhythm({ d }: Props) {
  const bins = activityByHour(d.series, (t) => +time(t).slice(0, 2))
  const weekdays = ['pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.', 'niedz.']
  return (
    <Card title="Rytm aktywności" action={<span className="subtle">≥100 m / sklasyfikowane</span>}>
      <div className="flex items-end gap-1 h-24">
        {bins.map(({ moving, total, times }, i) => {
          const title = i + ':00 · ' + pct(total ? moving / total : null)
          return (
            <button
              key={i}
              title={title}
              aria-label={title}
              disabled={!total}
              className="flex flex-col justify-end h-full min-w-0 flex-1 hover:bg-muted"
              onClick={() => d.seek(times.find((t) => t > d.sampleNow.HourMS) ?? times[0])}
            >
              <span
                className="bg-primary w-full rounded-t-sm"
                style={{ height: total ? (80 * moving) / total + '%' : 0 }}
              />
              <span className="text-[10px] subtle h-5">{i % 3 === 0 ? i + 'h' : ''}</span>
            </button>
          )
        })}
      </div>
      <div className="grid grid-cols-7 gap-1 mt-4">
        {weekdays.map((name) => {
          const rows = d.series.filter((v, i) => v.Classified > 0 && weekday[d.lo + i] === name)
          const ratio = rows.reduce((s, v) => s + v.Moving, 0) / rows.reduce((s, v) => s + v.Classified, 0)
          return (
            <button
              key={name}
              disabled={!rows.length}
              className="py-2 text-[11px] hover:text-primary"
              style={{
                background: rows.length
                  ? 'color-mix(in srgb,var(--color-primary) ' + (8 + ratio * 70) + '%,transparent)'
                  : undefined,
              }}
              onClick={() => d.seek((rows.find((v) => v.Moving > 0) ?? rows[0]).HourMS)}
            >
              {name}
              <br />
              {rows.length ? number(ratio * 100) + '%' : '—'}
            </button>
          )
        })}
      </div>
    </Card>
  )
}
function ownerID(id: string) {
  return workspace.devices[id]?.Owner.id ?? id
}
function Related({ d }: Props) {
  const p = d.phone!
  const pairs = p.events.pairs
    .filter((pair) => ownerID(pair.phone_a) !== ownerID(pair.phone_b))
    .toSorted((a, b) => b.together_s - a.together_s)
  return (
    <Card title="Współobecność">
      {pairs.map((pair) => {
        const other = phones.find((a) => a.id === (pair.phone_a === p.id ? pair.phone_b : pair.phone_a))
        return (
          other && (
            <Row
              key={other.id}
              title={other.owner.firstName + ' ' + other.owner.lastName}
              sub={other.id + ' · ' + pair.episodes + ' epizodów'}
              value={number(pair.together_s / 60) + ' min'}
              onClick={() => d.selectPhone(other)}
            />
          )
        )
      })}
      <p className="subtle">
        {!pairs.length && 'Brak epizodów. '}Bliskość urządzeń nie dowodzi relacji między ludźmi.
      </p>
    </Card>
  )
}
function Similar({ d }: Props) {
  const matches = useMemo(
    () =>
      sharedMovement(
        overview.Distribution.slice(d.lo, d.hi + 1).map((v) => v.Movement),
        d.phone!.id,
      ).filter(([id]) => ownerID(id) !== ownerID(d.phone!.id)),
    [d.lo, d.hi, d.phone],
  )
  return (
    <Card title="Zgodność klas telefonów">
      <p className="subtle">
        Godziny w tej samej klasie przemieszczenia, bez niepełnych godzin. Nie oznacza wspólnej trasy.
      </p>
      {matches.slice(0, 6).map(([id, count]) => {
        const other = phones.find((p) => p.id === id)!
        return (
          <Row
            key={id}
            title={other.owner.firstName + ' ' + other.owner.lastName}
            sub={id}
            value={count + ' h'}
            onClick={() => d.selectPhone(other)}
          />
        )
      })}
      {!matches.length && <p>Brak wspólnych godzin.</p>}
    </Card>
  )
}
function Compare({ d }: Props) {
  const p = d.phone
  const other = d.comparison
  const totals = other && compareHours(d.series, other.data.Series.slice(d.lo, d.hi + 1))
  return (
    <Card
      title="Porównanie grup"
      action={
        <button className="jump" onClick={() => d.setComparison({ filter: d.filter, data: d.data })}>
          <Pin size={14} />
          Przypnij
        </button>
      }
    >
      {other && totals && (
        <div className="mb-3 space-y-2">
          {[d, other].map(({ filter }, i) => {
            const { total, moving } = totals[i]
            const unit = cohorts[filter.cohort ?? '']?.MinAge ? 'osobogodz.' : 'telefonogodz.'
            return (
              <Stat key={i} label={(i ? 'Przypięta · ' : '') + label(filter)}>
                {total ? number(moving) + ' / ' + number(total) + ' ' + unit + ' · ' + pct(moving / total) : '—'}
              </Stat>
            )
          })}
          <p className="subtle">≥100 m / sklasyfikowane · tylko wspólne godziny z danymi</p>
        </div>
      )}
      <p className="subtle">
        {p ? 'Porównaj z grupą wieku' : 'Wybierz grupę odniesienia dla bieżącego zakresu'}
      </p>
      {Object.entries(cohorts)
        .filter(([, c]) => !p || (p.owner.age >= c.MinAge && p.owner.age <= c.MaxAge))
        .map(([id, c]) => (
          <Row key={id} title={c.Name} value="Porównaj" onClick={() => d.compareGroup(id)} />
        ))}
    </Card>
  )
}
const occupations: Record<string, string> = {
  office: 'Praca biurowa', remote: 'Praca zdalna', shift: 'Praca zmianowa', student: 'Studia',
  retired: 'Emerytura', tourist: 'Turystyka', unemployed: 'Bez zatrudnienia',
}
function Profile({ d }: Props) {
  const p = d.phone!,
    o = p.owner
  return (
    <>
      <section className="card between flex-wrap">
        <div className="flex items-center gap-3">
          <span className="avatar">
            {o.firstName[0]}
            {o.lastName[0]}
          </span>
          <div>
            <h2 className="text-base">
              {o.firstName} {o.lastName}
            </h2>
            <p className="subtle">
              {o.age} lat · {o.nationality} {o.occupation && '· ' + occupations[o.occupation]}
            </p>
            <p className="subtle">
              {o.id}
              {o.id && phones.filter((q) => q.owner.id === o.id && q.id !== p.id).map((q) => (
                <button key={q.id} className="jump ml-2" onClick={() => d.selectPhone(q)}>Drugi telefon · {q.id}</button>
              ))}
            </p>
          </div>
        </div>
        <button
          className="action w-auto"
          onClick={() => {
            d.setPerson(false)
            d.setPanel(true)
          }}
        >
          <Smartphone size={16} />
          {p.id}
        </button>
        <Jump onClick={() => d.focus({}, undefined, undefined, 'people')}>Wszystkie osoby</Jump>
      </section>
      <div className="duo">
        <Rhythm d={d} />
        <Card title="Najczęstsze postoje" action={<Jump onClick={() => d.navigate('places')}>Miejsca</Jump>}>
          {p.profile.places
            .filter((a) => a.visits)
            .sort((a, b) => b.visits - a.visits)
            .map((a) => (
              <Row
                key={a.place_id}
                title={placeLabel(p.profile, a.place_id)}
                sub={a.visits + ' wizyt · ' + a.visit_days + ' dni'}
                value={number(a.dwell_s / 3600, 1) + ' h'}
                onClick={() => {
                  d.navigate('map')
                  d.moveTo(center(coords(a), 6))
                }}
              />
            ))}
          {!p.profile.places.some((a) => a.visits) && <p className="subtle">Brak zakończonych postojów.</p>}
        </Card>
      </div>
      <div className="duo">
        <Card title="Powtarzalne trasy">
          {p.events.recurring.map((r) => (
            <Row
              key={r.First}
              title={placeName(p.profile, r.Origin) + ' → ' + placeName(p.profile, r.Destination)}
              value={r.Trips + ' × · ' + r.Days + ' dni'}
              onClick={() => d.visit(r.First)}
            />
          ))}
          {!p.events.recurring.length && <p className="subtle">Brak powtórzeń w różnych dniach.</p>}
        </Card>
        <Compare d={d} />
      </div>
      <div className="duo">
        <Locations d={d} />
        <Forecast d={d} />
      </div>
      <div className="duo">
        <Similar d={d} />
        <Related d={d} />
      </div>
      <Card title={'Całe przejazdy przecinające okres · ' + p.events.trips.length}>
        {p.events.trips.map((t) => (
          <Row
            key={t.from_visit_id}
            title={placeName(p.profile, t.origin) + ' → ' + placeName(p.profile, t.destination)}
            sub={date(t.start_ms) + ' · ' + time(t.start_ms) + ' – ' + time(t.end_ms)}
            value={number(t.distance_m / 1000, 1) + ' km'}
            onClick={() => d.visit(Math.max(hours[d.lo], t.start_ms))}
          />
        ))}
      </Card>
    </>
  )
}
function Clusters({ d }: Props) {
  return (
    <Card title="Skupiska i gęstość" action={<Jump onClick={() => d.navigate('map')}>Mapa</Jump>}>
      {d.dist.Clusters.map((c, i) => (
        <Row
          key={c.Cells.join()}
          title={'Skupisko ' + (i + 1)}
          sub={c.Cells.length + ' pól · ' + number(c.Density, 1) + ' tel./km² zajętych pól'}
          value={c.Total + ' tel.'}
          onClick={() => d.focus({ ...d.filter, device: undefined, cells: c.Cells }, c, undefined, 'map')}
        />
      ))}
      {!d.dist.Clusters.length && <p className="subtle">Brak skupisk w tej godzinie.</p>}
    </Card>
  )
}
export function Explore({ d }: Props) {
  const v = d.view
  if (v === 'forecast')
    return (
      <div className="duo">
        <Forecast d={d} />
        <Rhythm d={d} />
      </div>
    )
  if (d.restricted)
    return (
      <>
        <p className="card">
          Dane zbiorcze · min. {workspace.minimum} osób w każdej niepustej kategorii (≥100 m, &lt;100 m lub niepełne). Mniejsze wyniki i
          dane indywidualne są ukryte.{' '}
          <button className="text-primary" onClick={() => d.focus({ ...d.filter, cohort: undefined })}>
            Usuń filtr wieku
          </button>
        </p>
        <div className="duo">
          <Regions d={d} all />
          <div className="stack">
            <Compare d={d} />
            <Ages d={d} />
            <Forecast d={d} />
          </div>
        </div>
      </>
    )
  if (v === 'people') return d.phone ? <Profile d={d} /> : <People d={d} />
  if (v === 'places')
    return (
      <div className="duo">
        {manifest && <Locations d={d} all />}
        <div className="stack">
          <Regions d={d} all />
          <Clusters d={d} />
        </div>
      </div>
    )
  if (v === 'flows')
    return (
      <>
        <Flows d={d} all />
        <Rhythm d={d} />
      </>
    )
  if (v === 'links') {
    const place = d.filter.place && places[d.filter.place]
    const [x, y] = place ? meters([place.Lon, place.Lat]) : [0, 0]
    function distanceToPlace(p: (typeof places)[string]) {
      const [u, v] = meters([p.Lon, p.Lat])
      return Math.hypot(x - u, y - v)
    }
    return (
      <>
        <section className="card between flex-wrap">
          <b>{label(d.filter)}</b>
          <ArrowRight size={16} />
          <button className="jump" onClick={() => d.navigate('groups')}>
            Analizuj grupę
          </button>
          <button className="jump" onClick={() => d.navigate('map')}>
            Mapa
          </button>
        </section>
        <div className="duo">
          {d.phone ? <Related d={d} /> : <People d={d} />}
          <div className="stack">
            {d.phone ? <Similar d={d} /> : <Ages d={d} />}
            {!place && <Locations d={d} />}
            {place && (
              <Card title="Inne miejsca w okolicy">
                {Object.values(places)
                  .filter((p) => p.ID !== place.ID)
                  .sort(
                    (a, b) =>
                      distanceToPlace(a) - distanceToPlace(b),
                  )
                  .slice(0, 5)
                  .map((p) => (
                    <Row key={p.ID} title={p.Name} sub={p.Kind} onClick={() => d.focus({ place: p.ID })} />
                  ))}
              </Card>
            )}
          </div>
        </div>
      </>
    )
  }
  if (v === 'groups')
    return (
      <>
        <div className="duo">
          <Compare d={d} />
          {manifest ? <Ages d={d} /> : <Regions d={d} />}
        </div>
        <div className="duo">
          <Rhythm d={d} />
          <Movement d={d} />
        </div>
        <div className="duo">
          {manifest && <People d={d} />}
          <div className="stack">
            {manifest && <Locations d={d} />}
            <Clusters d={d} />
          </div>
        </div>
      </>
    )
  return (
    <>
      <Metrics d={d} />
      <div className="duo">
        <Movement d={d} />
        <Regions d={d} />
      </div>
      {manifest ? <Flows d={d} /> : <Clusters d={d} />}
    </>
  )
}
