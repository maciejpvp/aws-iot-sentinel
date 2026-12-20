import { slugs } from '../routes'
import { personPath } from '../lib/navigation'
import { useMemo } from 'react'
import { Clock3, MapPin } from 'lucide-react'
import { MatchLegend, PlaceIcon } from '../components/Details'
import { Sections } from '../components/Sections'
import { TimeBars, hourLabel } from '../components/TimeBars'
import type { Dashboard } from '../hooks/useDashboard'
import { center } from '../lib/map'
import { placeName } from '../lib/places'
import { coords, date, hours, iso, localMinute, time } from '../lib/release'
import { stayAverages, staySummary } from '../lib/stays'
import type { Profile, Stay } from '../lib/types'
import { Card, Jump, Locations } from './ActivityView'

const weekdays = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela']
function duration(ms: number) {
  const m = Math.round(ms / 60000)
  if (ms > 0 && !m) return '<1 min'
  if (m < 60) return m + ' min'
  return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '')
}

function Visit({ v }: { v: Stay }) {
  const overnight = iso(v.start_ms) !== iso(v.end_ms)
  return (
    <div className="between visit">
      <span>
        <span>
          {v.clipped_start && 'Od początku zakresu · '}
          {date(v.start_ms)} <b>{time(v.start_ms)}</b>
        </span>
        {' → '}
        <span>
          {overnight && date(v.end_ms) + ' '}
          <b>{time(v.end_ms)}</b>
          {v.clipped_end && ' · do końca zakresu'}
        </span>
      </span>
      <strong>{duration(v.end_ms - v.start_ms)}</strong>
    </div>
  )
}

function Analysis({ d, place }: { d: Dashboard; place: Profile['places'][number] }) {
  const visits = d.phone!.events.visits
  const tabs = ['Rytm', 'Dni', 'Tygodnie', 'Historia']
  const tab = tabs.find((t) => slugs[t] === d.params.period) ?? tabs[0]
  const change = (next: string) =>
    d.update(
      {},
      '/people/' + personPath(d.phone!) + '/places/' + encodeURIComponent(place.place_id) + '/' + slugs[next],
    )
  const id = place.place_id
  const s = useMemo(
    () =>
      staySummary(
        (visits ?? []).filter((v) => v.place_id === id),
        hours.slice(d.lo, d.hi + 1),
        iso,
        localMinute,
      ),
    [visits, id, d.lo, d.hi],
  )
  const total = place.dwell_s * 1000
  const avg = stayAverages(total, s.days.length)
  const periods = tab === 'Dni' ? s.days : s.weeks
  const peak = Math.max(1, ...periods.map((p) => p.ms))
  return (
    <Card
      title={placeName(d.phone!.profile, id) + ' · ' + id}
      help="Czas zakończonych wizyt w zakresie, według czasu Nowego Jorku. Średnia dzienna obejmuje też dni bez postojów i niepełne dni. Średnią na 7 dni podajemy od 7 dni w zakresie. Średnie godziny są kołowe, bez końców uciętych przez filtr. Tydzień zaczyna się w poniedziałek. Słupki pokazują, w ilu dniach odnotowano postój. Średnia przy słupku obejmuje każdy dzień z daną godziną lub dniem tygodnia w zakresie."
      action={
        <Jump
          onClick={() => {
            d.navigate('map')
            d.moveTo(center(coords(place), 6))
          }}
        >
          Na mapie
        </Jump>
      }
    >
      {s.history.length > 0 && (
        <div className="last-stay">
          <h3 className="flex items-center gap-2">
            <Clock3 size={13} />
            Ostatni postój w zakresie
          </h3>
          <Visit v={s.history[0]} />
          <div className="subtle text-xs mt-1 flex flex-wrap gap-x-4">
            <span>
              Śr. początek <b>{s.arrival}</b>
            </span>
            <span>
              Śr. koniec <b>{s.departure}</b>
            </span>
          </div>
        </div>
      )}
      <div className="stay-means">
        {[
          ['Śr. wizyta', duration(total / place.visits)],
          ['Śr. na dzień', duration(avg.day)],
          ['Śr. na 7 dni', avg.week === null ? '—' : duration(avg.week)],
        ].map(([label, value]) => (
          <div key={label}>
            <span className="subtle">{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {s.history.length ? (
        <>
          <Sections label="Analiza postoju" items={tabs} value={tab} change={change} />
          {tab === 'Rytm' ? (
            <>
              {[s.weekdays, s.hours].map((bins, i) => {
                const name = i ? 'Godziny' : 'Dni tygodnia'
                return (
                  <div className="stay-chart" key={name}>
                    <h3>{name} · dni z postojem</h3>
                    <TimeBars
                      counts={!i}
                      name={name}
                      bars={bins.map(({ active, days, ms }, j) => ({
                        value: active,
                        label: i ? hourLabel(j) : weekdays[j],
                        tick: i ? (j % 3 ? '' : String(j)) : weekdays[j].slice(0, 3),
                        detail: days
                          ? active +
                            ' z ' +
                            days +
                            (days === 1 ? ' dnia · śr. ' : ' dni · śr. ') +
                            duration(ms / days) +
                            ' · łącznie ' +
                            duration(ms)
                          : 'Poza zakresem',
                      }))}
                    />
                  </div>
                )
              })}
            </>
          ) : tab === 'Historia' ? (
            <div className="stay-log" key={tab} tabIndex={0} aria-label="Historia postojów" role="region">
              {s.history.map((v) => (
                <Visit v={v} key={v.start_ms} />
              ))}
            </div>
          ) : (
            <div className="stay-log" key={tab} tabIndex={0} aria-label={tab} role="region">
              {periods.map((p) => (
                <div key={p.start} className="stay-period">
                  <div className="between">
                    <span>
                      {date(p.start)}
                      {p.days > 1 ? ' – ' + date(p.last) : ''}
                    </span>
                    <strong>{duration(p.ms)}</strong>
                  </div>
                  <i style={{ width: (p.ms / peak) * 100 + '%' }} />
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="subtle">
          {visits
            ? 'Brak zakończonych wizyt.'
            : 'Ta wersja API udostępnia tylko sumy. Historia i wykresy będą dostępne po ponownym uruchomieniu zaktualizowanego API.'}
        </p>
      )}
    </Card>
  )
}

export function Stays({ d }: { d: Dashboard }) {
  const { profile } = d.phone!
  const id = d.params.stayId
  const choose = (id: string) =>
    d.update({}, '/people/' + personPath(d.phone!) + '/places/' + encodeURIComponent(id) + '/rhythm')
  const places = profile.places.filter((p) => p.visits).sort((a, b) => b.visits - a.visits)
  const selected = places.find((p) => p.place_id === id) ?? places[0]
  return (
    <>
      <div className="duo stays">
        <Card
          title="Najczęstsze postoje"
          icon={MapPin}
          action={<Jump onClick={() => d.navigate('places')}>Miejsca</Jump>}
          help="Wybierz miejsce, aby zobaczyć zakończone wizyty i czas postojów w wybranym okresie."
        >
          <MatchLegend />
          <div className="stay-list">
            {places.map((p) => (
              <button key={p.place_id} aria-pressed={p === selected} onClick={() => choose(p.place_id)}>
                <div className="between">
                  <strong>
                    <PlaceIcon kind={profile.labels?.[p.place_id]?.kind} /> {placeName(profile, p.place_id)}{' '}
                    <small>{p.place_id}</small>
                  </strong>
                  <b>{duration(p.dwell_s * 1000)}</b>
                </div>
                <span className="subtle">
                  <span>Wizyty · {p.visits}</span>
                  <span>Dni · {p.visit_days}</span>
                  <span>Śr. {duration((p.dwell_s * 1000) / p.visits)}</span>
                </span>
              </button>
            ))}
          </div>
          {!selected && <p className="subtle py-3">Brak zakończonych postojów.</p>}
        </Card>
        {selected && <Analysis key={selected.place_id} d={d} place={selected} />}
      </div>
      <details className="stay-nearby">
        <summary className="cursor-pointer">Obecność w pobliżu miejsc OSM</summary>
        <Locations d={d} all />
      </details>
    </>
  )
}
