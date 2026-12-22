import { Tags, Connections } from './Discovery'
import { Combobox } from '../components/ui/Combobox'
import { occupations } from '../lib/groups'
import { Stays } from './Stays'
import { Fragment, memo, useMemo, useState } from 'react'
import { CalendarDays, Smartphone } from 'lucide-react'
import { Trips } from './Trips'
import { MapView, Ranking } from './MapView'
import { type Dashboard } from '../hooks/useDashboard'
import {
  categories,
  phones,
  number,
  time,
  date,
  pct,
  workspace,
  manifest,
  meters,
  hours,
  hour,
  places,
} from '../lib/release'
import { activityByHour, sharedMovement } from '../lib/windows'
import { PlaceIcon, Row } from '../components/Details'
import { label } from '../components/Relations'
import { Card, Jump, Locations, Metrics, Movement, Forecast, Ages, Flows } from './ActivityView'
import { Input } from '../components/ui/input'
type Props = { d: Dashboard }
function People({ d }: Props) {
  const query = d.query.get('q') ?? ''
  const current = d.section === 'Bieżąca godzina'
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
      help="Lista zawiera po jednym wierszu na telefon z pomiarem. Liczba właścicieli uwzględnia wiele telefonów tej samej osoby. Wyszukiwanie zawęża oba liczniki."
      title={`Osoby · ${new Set(members.map((p) => p.owner.id ?? p.id)).size} / telefony · ${members.length}`}
    >
      <p className="subtle mb-2">
        {current ? date(d.now) + ' · ' + time(d.sampleNow.HourMS) : 'Cały wybrany okres'} · jeden wiersz na
        telefon
      </p>
      <Input
        placeholder="Nazwisko, kraj, zajęcie lub telefon…"
        aria-label="Filtr osób"
        value={query}
        onChange={(e) => d.update({ q: e.target.value }, undefined, true)}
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
export const localHour = hours.map((t) => +time(t).slice(0, 2))
const dayNames = Array.from({ length: 7 }, (_, i) =>
  new Intl.DateTimeFormat('pl-PL', { timeZone: 'UTC', weekday: 'short' }).format(Date.UTC(2024, 0, 1 + i)),
)

export function Rhythm({ d }: Props) {
  return <Weekly series={d.series} lo={d.lo} slot={d.slot} restricted={d.restricted} seek={d.seek} />
}

export const Weekly = memo(function Weekly(
  d: Pick<Dashboard, 'series' | 'lo' | 'slot' | 'restricted' | 'seek'> & { title?: string; color?: string },
) {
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
    <Card
      help="Kolor to odsetek sklasyfikowanych telefonogodzin lub osobogodzin z ruchem netto ≥100 m dla tego dnia tygodnia i godziny. Kropka oznacza lukę. Wybór przesuwa czas do pasującego odczytu."
      title={d.title ?? 'Rytm tygodnia'}
      icon={CalendarDays}
      action={<span className="subtle">≥100 m netto</span>}
    >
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
                  tabIndex={-1}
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
                            'color-mix(in srgb,' +
                            (d.color ?? 'var(--mobility)') +
                            ' ' +
                            (14 + 86 * ratio) +
                            '%,var(--color-card))',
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
      <Combobox
        aria-label="Odczyt rytmu tygodnia"
        className="field heat-select"
        value=""
        onValueChange={(next) => {
          if (next) d.seek(+next)
        }}
        options={[
          { value: '', label: 'Wybierz dzień i godzinę' },
          ...bins.flatMap((row, j) =>
            row.map(({ total, moving, times }, i) => ({
              disabled: !total,
              value: times.find((t) => t > hours[d.slot]) ?? times[0] ?? -1,
              label:
                dayNames[j] +
                ' ' +
                i +
                ':00 · ' +
                pct(total ? moving / total : null) +
                ' · ' +
                times.length +
                ' godz.',
            })),
          ),
        ]}
      />
      <div className="between mt-3 flex-wrap">
        <b>
          {dayNames[day]} {h}:00 · {pct(bin?.total ? bin.moving / bin.total : null)} · {bin?.times.length}{' '}
          godz.
        </b>
        <span className="flex items-center gap-2">
          0%{' '}
          <span
            className="scale"
            style={{ background: d.color && 'linear-gradient(to right,var(--color-muted),' + d.color + ')' }}
          />{' '}
          100% · luka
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
    .filter(
      (pair) =>
        ownerID(pair.phone_a) !== ownerID(pair.phone_b) &&
        (!d.discovery.group ||
          [pair.phone_a, pair.phone_b].every((id) => d.discovery.group!.members.includes(ownerID(id)))),
    )
    .toSorted((a, b) => b.together_s - a.together_s)
  return (
    <Card
      help="Suma minut wspólnych epizodów telefonów różnych osób w okresie. Współobecność nie dowodzi relacji."
      title="Współobecność"
    >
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
        d.overview.Distribution.slice(d.lo, d.hi + 1).map((v) => v.Movement),
        d.phone!.id,
      ).filter(
        ([id]) =>
          ownerID(id) !== ownerID(d.phone!.id) &&
          (!d.discovery.group || d.discovery.group.members.includes(ownerID(id))),
      ),
    [d.lo, d.hi, d.phone, d.discovery.group],
  )
  return (
    <Card
      help="Liczba wspólnych godzin z jednakową pełną klasyfikacją ruchu w okresie. Nie oznacza wspólnej trasy."
      title="Zgodność klas telefonów"
    >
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
function Profile({ d }: Props) {
  const p = d.phone!,
    o = p.owner
  return (
    <>
      <section className="profile-id between flex-wrap gap-2">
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
            d.setInspector('Telefon')
            d.setPanel(true)
          }}
        >
          <Smartphone size={16} />
          {p.id}
        </button>
        <Jump onClick={() => d.focus({}, undefined, undefined, 'people')}>Wszystkie osoby</Jump>
      </section>
      <Tags d={d} />
      {['Podsumowanie', 'Przejazdy', 'Powtarzalne trasy'].includes(d.section) && <Trips d={d} />}
      {d.section === 'Podsumowanie' && (
        <div className="between flex-wrap gap-2">
          <p className="subtle">Dane dotyczą wybranego telefonu. Dom i praca to hipotezy dla wydania.</p>
          <Jump onClick={() => d.navigate('groups')}>Przejdź do grup zbiorczych</Jump>
        </div>
      )}
      {d.section === 'Miejsca' && <Stays key={p.id} d={d} />}
      {d.section === 'Prognozy' && (
        <div className="duo">
          <Forecast d={d} />
          <Rhythm d={d} />
        </div>
      )}
      {d.section === 'Powiązania' && (
        <div className="duo">
          <Similar d={d} />
          <Related d={d} />
        </div>
      )}
    </>
  )
}
function Clusters({ d }: Props) {
  return (
    <Card
      help="Telefony na km² zajętych pól w godzinie. Pola 250 × 250 m łączymy również po przekątnej."
      title="Skupiska i gęstość"
      action={
        <Jump
          onClick={() => {
            d.navigate('map', 'clusters')
          }}
        >
          Mapa
        </Jump>
      }
    >
      {d.dist.Clusters.map((c) => (
        <Row
          key={c.Cells.join()}
          title={c.Area ? '≈ ' + c.Area : 'Skupisko'}
          sub={c.Cells.length + ' pól · ' + number(c.Density, 1) + ' tel./km² zajętych pól'}
          value={c.Total + ' tel.'}
          onClick={() => {
            d.changeLayer('clusters')
            d.choose(d.slot + '/' + c.Cells.join())
          }}
        />
      ))}
      {!d.dist.Clusters.length && <p className="subtle">Brak skupisk w tej godzinie.</p>}
    </Card>
  )
}
function Restricted({ d }: Props) {
  return (
    <Card
      help="Dla wieku dostępne są agregaty osób. Nie udostępniamy telefonów ani przepływów w tym przekroju."
      title="Dostęp ograniczony"
    >
      <p className="subtle">Ta sekcja jest niedostępna dla grup wieku.</p>
      <Jump onClick={() => d.applyFilter({ cohort: undefined })}>Usuń filtr wieku</Jump>
    </Card>
  )
}

export function PeopleView({ d }: Props) {
  if (d.restricted) return <Restricted d={d} />
  return d.phone ? <Profile d={d} /> : <People d={d} />
}

export function FlowsView({ d }: Props) {
  return d.restricted ? <Restricted d={d} /> : <Flows d={d} all />
}

export function ForecastView({ d }: Props) {
  return d.section === 'Rytm tygodnia' ? <Rhythm d={d} /> : <Forecast d={d} />
}

export function GeographyView({ d }: Props) {
  if (d.section === 'Rytm tygodnia' || d.section === 'Prognoza') return <ForecastView d={d} />
  if (d.section === 'Skupiska') return <Clusters d={d} />
  if (d.section === 'Ranking') return <Ranking d={d} />
  if (d.section === 'Miejsca' || d.section === 'Miejsca OSM') return <Locations d={d} all />
  if (d.section === 'Przemieszczenia')
    return (
      <div className="duo">
        <Movement d={d} />
        {manifest ? <Flows d={d} /> : <Clusters d={d} />}
      </div>
    )
  return (
    <>
      {d.view === 'overview' && <Metrics d={d} />}
      <MapView d={d} />
    </>
  )
}

export function LinksView({ d }: Props) {
  if (d.restricted) return <Restricted d={d} />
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
        <span className="subtle">Otwórz analizę dla tego wyboru</span>
        <button className="jump" onClick={() => d.navigate('groups')}>
          Analizuj grupę
        </button>
        <button className="jump" onClick={() => d.navigate('map')}>
          Mapa
        </button>
      </section>
      {!d.phone && d.discovery.group && <Connections d={d} />}
      <p className="subtle">Bliskość urządzeń lub miejsc nie potwierdza relacji między osobami.</p>
      {d.section === d.sections[0] && (d.phone ? <Related d={d} /> : <People d={d} />)}
      {d.section === d.sections[1] && (d.phone ? <Similar d={d} /> : <Ages d={d} />)}
      {d.section === 'Miejsca' && (
        <div className="stack">
          {!place && <Locations d={d} />}
          {place && (
            <Card
              help="Pięć najbliższych punktów OSM według odległości w linii prostej. Lokalizacja jest stała dla wydania."
              title="Inne miejsca w okolicy"
            >
              {Object.values(places)
                .filter((p) => p.ID !== place.ID)
                .sort((a, b) => distanceToPlace(a) - distanceToPlace(b))
                .slice(0, 5)
                .map((p) => (
                  <Row
                    key={p.ID}
                    title={
                      <>
                        <PlaceIcon kind={p.Kind} /> {p.Name}
                      </>
                    }
                    sub={p.Kind}
                    onClick={() => d.applyFilter({ place: p.ID })}
                  />
                ))}
            </Card>
          )}
        </div>
      )}
    </>
  )
}
