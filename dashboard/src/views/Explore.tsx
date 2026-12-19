import { placeName, placeDetails } from '../lib/places'
import { Fragment, memo, useMemo, useState } from 'react'
import { CalendarDays, Users, GitCompare, Smartphone, ArrowRight, Pin } from 'lucide-react'
import { groupTabs, type Dashboard } from '../hooks/useDashboard'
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
  coords,
  meters,
  hours,
  hour,
  places,
} from '../lib/release'
import { center } from '../lib/map'
import { compareHours, activityByHour, sharedMovement } from '../lib/windows'
import { MatchLegend, PlaceIcon, Row, Stat } from '../components/Details'
import { label } from '../components/Relations'
import {
  Card,
  Jump,
  Geography,
  Regions,
  Locations,
  Metrics,
  Movement,
  Forecast,
  Ages,
  Flows,
} from './ActivityView'
import { Input } from '../components/ui/input'
type Props = { d: Dashboard }
function People({ d }: Props) {
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(false)
  const ids = useMemo(() => {
    const ids = new Map<string, number>()
    for (const dist of current ? [d.dist] : d.data.Distribution.slice(d.lo, d.hi + 1))
      for (const id of Object.keys(dist.Movement)) ids.set(id, (ids.get(id) ?? 0) + 1)
    return ids
  }, [current, d.data, d.lo, d.hi, current ? d.slot : null])
  const members = phones
    .filter(
      ({ id, owner: o }) =>
        ids.has(id) &&
        [id, o.id, o.firstName, o.lastName, o.nationality, occupations[o.occupation ?? '']]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase()),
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
const localHour = hours.map((t) => +time(t).slice(0, 2))
const dayNames = Array.from({ length: 7 }, (_, i) =>
  new Intl.DateTimeFormat('pl-PL', { timeZone: 'UTC', weekday: 'short' }).format(Date.UTC(2024, 0, 1 + i)),
)

export function Rhythm({ d }: Props) {
  return <Weekly series={d.series} lo={d.lo} slot={d.slot} restricted={d.restricted} seek={d.seek} />
}

const Weekly = memo(function Weekly(d: Pick<Dashboard, 'series' | 'lo' | 'slot' | 'restricted' | 'seek'>) {
  const bins = useMemo(
    () =>
      dayNames.map((day) =>
        activityByHour(
          d.series.filter((v, i) => weekday[d.lo + i] === day && v.Total >= 0),
          (t) => localHour[(t - hours[0]) / hour],
        ),
      ),
    [d.series, d.lo],
  )
  const [selected, select] = useState<[number, number]>()
  const [day, h] = selected ?? [dayNames.indexOf(weekday[d.slot]), localHour[d.slot]]
  const bin = bins[day]?.[h]
  return (
    <Card title="Rytm tygodnia" icon={CalendarDays} action={<span className="subtle">≥100 m netto</span>}>
      <div className="heat">
        <span />
        {bins[0].map((_, i) => (
          <span key={i}>{i % 3 === 0 ? i : ''}</span>
        ))}
        {bins.map((row, j) => (
          <Fragment key={j}>
            <span>{dayNames[j]}</span>
            {row.map(({ total, moving, times }, i) => {
              const ratio = total ? moving / total : null
              const text = dayNames[j] + ' ' + i + ':00 · ' + pct(ratio) + ' · ' + times.length + ' godz.'
              return (
                <button
                  key={i}
                  title={text}
                  aria-label={text}
                  disabled={!total}
                  aria-pressed={times.includes(hours[d.slot])}
                  onMouseEnter={() => select([j, i])}
                  onMouseLeave={() => select(undefined)}
                  onFocus={() => select([j, i])}
                  onBlur={() => select(undefined)}
                  style={
                    ratio == null
                      ? undefined
                      : {
                          background:
                            'color-mix(in srgb,var(--mobility) ' + (14 + 86 * ratio) + '%,var(--color-card))',
                        }
                  }
                  onClick={() => d.seek(times.find((t) => t > hours[d.slot]) ?? times[0])}
                >
                  {!total && '·'}
                </button>
              )
            })}
          </Fragment>
        ))}
      </div>
      <div className="between mt-3 flex-wrap">
        <b>
          {dayNames[day]} {h}:00 · {pct(bin?.total ? bin.moving / bin.total : null)} · {bin?.times.length}{' '}
          godz.
        </b>
        <span className="flex items-center gap-2">
          0% <span className="scale" /> 100% · luka
        </span>
      </div>
      <p className="subtle mt-2">
        Udział w sklasyfikowanych {d.restricted ? 'osobogodzinach' : 'telefonogodzinach'} w okresie. Kropka
        oznacza brak klasyfikacji lub danych.
      </p>
      <details>
        <summary>Według dnia tygodnia i godziny</summary>
        <div className="grid grid-cols-4 gap-1">
          {[...bins, ...bins[0].map((_, i) => bins.map((row) => row[i]))].map((cells, i) => {
            const total = cells.reduce((n, c) => n + c.total, 0)
            const moving = cells.reduce((n, c) => n + c.moving, 0)
            const times = cells.flatMap((c) => c.times).sort((a, b) => a - b)
            return (
              <button
                key={i}
                className="bg-muted p-1 rounded hover:text-primary"
                disabled={!total}
                title={total ? number(moving) + ' / ' + number(total) : 'Brak klasyfikacji'}
                onClick={() => d.seek(times.find((t) => t > hours[d.slot]) ?? times[0])}
              >
                <span className="block subtle">{dayNames[i] ?? i - 7 + ':00'}</span>
                {pct(total ? moving / total : null)}
              </button>
            )
          })}
        </div>
      </details>
    </Card>
  )
})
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
  const totals = useMemo(
    () => other && !d.mismatch && compareHours(d.series, other.data.Series.slice(d.lo, d.hi + 1)),
    [other, d.mismatch, d.series, d.lo, d.hi],
  )
  return (
    <Card
      icon={GitCompare}
      title="Porównanie grup"
      action={
        <button className="jump" onClick={() => d.setComparison({ filter: d.filter, data: d.data })}>
          <Pin size={14} />
          Przypnij
        </button>
      }
    >
      {other && (
        <button className="jump mb-3" onClick={() => d.setComparison(null)}>
          Usuń porównanie · {label(other.filter)} ×
        </button>
      )}
      {other && d.mismatch && (
        <>
          <p className="subtle">{d.mismatch}</p>
          <p className="my-2">
            Osobne obserwacje · {time(d.sampleNow.HourMS)} · ≥100 m netto / sklasyfikowane
          </p>
          {[d, other].map(({ filter, data }, i) => {
            const s = data.Series[d.slot]
            return (
              <Stat
                key={i}
                label={label(filter) + (cohorts[filter.cohort ?? '']?.MinAge ? ' · osoby' : ' · telefony')}
              >
                {s.Classified ? s.Moving + ' / ' + s.Classified : '—'}
              </Stat>
            )
          })}
        </>
      )}
      {other && totals && (
        <div className="mb-3 space-y-2">
          {[d, other].map(({ filter }, i) => {
            const { total, moving } = totals[i]
            const unit = cohorts[filter.cohort ?? '']?.MinAge ? 'osobogodz.' : 'telefonogodz.'
            return (
              <div key={i}>
                <Stat label={(i ? 'Przypięta · ' : '') + label(filter)}>
                  {total
                    ? number(moving) + ' / ' + number(total) + ' ' + unit + ' · ' + pct(moving / total)
                    : '—'}
                </Stat>
                {!!total && (
                  <div className="h-2 mt-2 rounded bg-muted">
                    <div
                      className="h-full rounded"
                      style={{
                        width: (100 * moving) / total + '%',
                        background: i ? 'var(--geo)' : 'var(--mobility)',
                      }}
                    />
                  </div>
                )}
              </div>
            )
          })}
          <p className="subtle">
            {totals[0].total
              ? '≥100 m netto / sklasyfikowane · tylko wspólne godziny. Grupy mogą się pokrywać.'
              : 'Brak wspólnych godzin z klasyfikacją.'}
          </p>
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
  office: 'Praca biurowa',
  remote: 'Praca zdalna',
  shift: 'Praca zmianowa',
  student: 'Studia',
  retired: 'Emerytura',
  tourist: 'Turystyka',
  unemployed: 'Bez zatrudnienia',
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
              {o.id &&
                phones
                  .filter((q) => q.owner.id === o.id && q.id !== p.id)
                  .map((q) => (
                    <button key={q.id} className="jump ml-2" onClick={() => d.selectPhone(q)}>
                      Drugi telefon · {q.id}
                    </button>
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
      <p className="subtle">
        Obserwacje dotyczą telefonu. Dom i praca to hipotezy dla wydania. Kreska oznacza niedostępny wynik.
      </p>
      <div className="duo">
        <Rhythm d={d} />
        <Card title="Najczęstsze postoje" action={<Jump onClick={() => d.navigate('places')}>Miejsca</Jump>}>
          <MatchLegend />
          {p.profile.places
            .filter((a) => a.visits)
            .sort((a, b) => b.visits - a.visits)
            .map((a) => (
              <Row
                key={a.place_id}
                title={<><PlaceIcon kind={p.profile.labels?.[a.place_id]?.kind} /> {placeName(p.profile, a.place_id)}</>}
                sub={a.visits + ' wizyt · ' + a.visit_days + ' dni · ' + placeDetails(p.profile, a.place_id)}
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
      {d.dist.Clusters.map((c) => (
        <Row
          key={c.Cells.join()}
          title={c.Area ? '≈ ' + c.Area : 'Skupisko'}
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
  if (v === 'groups') return <Groups d={d} />
  if (d.restricted && !['overview', 'places'].includes(v))
    return (
      <Card title="Dostęp ograniczony">
        <p className="subtle">Ta sekcja jest niedostępna dla grup wieku.</p>
        <Jump onClick={() => d.navigate('groups')}>Analiza grupy</Jump>
      </Card>
    )
  if (v === 'people') return d.phone ? <Profile d={d} /> : <People d={d} />
  if (v === 'places' || v === 'overview')
    return (
      <>
        {v === 'overview' && !d.restricted && <Metrics d={d} />}
        <div className="spatial">
          <Geography d={d} />
          <Regions d={d} all={v === 'places'} />
        </div>
        {v === 'overview' ? (
          <>
            <div className="duo">
              <Rhythm d={d} />
              {manifest && !d.restricted ? <Locations d={d} /> : <Forecast d={d} />}
            </div>
            {!d.restricted && (
              <details>
                <summary>Przemieszczenia i przepływy</summary>
                <div className="duo">
                  <Movement d={d} />
                  {manifest ? <Flows d={d} /> : <Clusters d={d} />}
                </div>
              </details>
            )}
          </>
        ) : (
          !d.restricted && (
            <div className="duo">
              {manifest && <Locations d={d} all />}
              <Clusters d={d} />
            </div>
          )
        )}
      </>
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
        <p className="subtle">Bliskość urządzeń lub miejsc nie potwierdza relacji między osobami.</p>
        <div className="duo">
          {d.phone ? <Related d={d} /> : <People d={d} />}
          <div className="stack">
            {d.phone ? <Similar d={d} /> : <Ages d={d} />}
            {!place && <Locations d={d} />}
            {place && (
              <Card title="Inne miejsca w okolicy">
                {Object.values(places)
                  .filter((p) => p.ID !== place.ID)
                  .sort((a, b) => distanceToPlace(a) - distanceToPlace(b))
                  .slice(0, 5)
                  .map((p) => (
                    <Row key={p.ID} title={<><PlaceIcon kind={p.Kind} /> {p.Name}</>} sub={p.Kind} onClick={() => d.focus({ place: p.ID })} />
                  ))}
              </Card>
            )}
          </div>
        </div>
      </>
    )
  }
  return null
}
function Groups({ d }: Props) {
  return (
    <>
      <div className="tabs">
        {groupTabs.map((name) => (
          <button key={name} aria-pressed={d.tab === name} onClick={() => d.setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <div key={d.tab} className="stack reveal">
        {d.tab === 'Porównanie' ? (
          <Compare d={d} />
        ) : d.tab === 'Rytm' ? (
          <>
            <Rhythm d={d} />
            <Forecast d={d} />
          </>
        ) : d.tab === 'Geografia' ? (
          <>
            <div className="spatial">
              <Geography d={d} />
              <Regions d={d} all />
            </div>
            {!d.restricted && (
              <div className="duo">
                {manifest && <Locations d={d} />}
                <Clusters d={d} />
              </div>
            )}
          </>
        ) : (
          <>
            <div className="spatial">
              <Geography d={d} />
              <div className="stack">
                <Card title={d.restricted ? 'Osoby z pomiarem' : 'Telefony z pomiarem'} icon={Users}>
                  <strong className="text-3xl">
                    {d.sampleNow.Total < 0 ? '—' : number(d.sampleNow.Total)}
                  </strong>
                  <span className="subtle ml-2">{time(d.sampleNow.HourMS)}</span>
                  <Stat label="Godziny z klasyfikacją">
                    {d.series.filter((v) => v.Classified > 0).length} / {d.series.length}
                  </Stat>
                </Card>
                {manifest ? <Ages d={d} /> : <Regions d={d} />}
              </div>
            </div>
            {!d.restricted && (
              <details>
                <summary>Klasy przemieszczeń</summary>
                <Movement d={d} />
              </details>
            )}
            {manifest && !d.restricted && (
              <details>
                <summary>Osoby w grupie</summary>
                <People d={d} />
              </details>
            )}
          </>
        )}
      </div>
    </>
  )
}
