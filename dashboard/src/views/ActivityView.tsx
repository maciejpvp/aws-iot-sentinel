import { useLayoutEffect, useRef } from 'react'
import {
  ArrowUpRight,
  MapPin,
  Users,
  Activity,
  Layers,
  MapPinned,
  ChevronRight,
  Route,
  TriangleAlert,
  ChartColumn,
  Radio,
} from 'lucide-react'
import {
  boundary,
  categories,
  number,
  pct,
  period,
  date,
  phones,
  manifest,
  workspace,
  places,
  cohorts,
  type Filter,
} from '../lib/release'
import type { Dashboard } from '../hooks/useDashboard'
import { Row, Stat } from '../components/Details'
import { label } from '../components/Relations'
import { drawBase, viewport } from '../lib/map'
import type { ReactNode } from 'react'
type Props = { d: Dashboard }
export const ranked = (counts: Record<string, number>) => Object.entries(counts).sort((a, b) => b[1] - a[1])
export function Card({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="card">
      <h2 className="between">
        {title}
        {action}
      </h2>
      {children}
    </section>
  )
}
export function Jump({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button className="jump" onClick={onClick}>
      {children}
      <ArrowUpRight size={14} />
    </button>
  )
}
export function Metrics({ d }: Props) {
  const { sampleNow: s, dist } = d
  const metrics = [
    ['Telefony', s.Total, Users, 'var(--color-primary)', 'people', d.series.map((v) => v.Total)],
    ['Netto ≥100 m', s.Moving, Activity, '#40cbb0', 'groups', d.series.map((v) => v.Moving)],
    [
      'Aktywne rejony',
      Object.keys(dist.Areas).length,
      MapPinned,
      '#b092fc',
      'places',
      d.data.Distribution.slice(d.lo, d.hi + 1).map((v) => Object.keys(v.Areas).length),
    ],
    [
      'Skupiska',
      dist.Clusters.length,
      Layers,
      '#efb76a',
      'map',
      d.data.Distribution.slice(d.lo, d.hi + 1).map((v) => v.Clusters.length),
    ],
  ] as const
  return (
    <div className="metrics">
      {metrics.map(([name, value, Icon, color, target, values], i) => {
        const peak = Math.max(1, ...values)
        const line = values
          .map((n, j) =>
            [(j * 100) / Math.max(1, values.length - 1), 26 - (23 * Math.max(0, n)) / peak].join(','),
          )
          .join(' ')
        return (
          <button
            key={name}
            className="card"
            onClick={() => d.navigate(!manifest && i === 0 ? 'groups' : target)}
          >
            <span className="flex items-center gap-2 subtle">
              <Icon size={16} color={color} />
              {name}
            </span>
            <div className="between mt-2">
              <strong>{s.Total < 0 || (i === 1 && !s.Classified) ? '—' : number(value)}</strong>
              {i === 0 && phones.length > 0 && !Object.values(d.filter).some(Boolean) ? (
                <span className="text-sm subtle">/ {phones.length}</span>
              ) : (
                <svg style={{ visibility: d.series.some((v) => v.Total < 0 || (i === 1 && !v.Classified)) ? 'hidden' : 'visible' }} viewBox="0 0 100 30" className="w-[53%] h-8" preserveAspectRatio="none" aria-hidden>
                  <defs>
                    <linearGradient id={'fill' + i} x2="0" y2="1">
                      <stop stopColor={color} stopOpacity=".35" />
                      <stop offset="1" stopColor={color} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <polygon points={'0,30 ' + line + ' 100,30'} fill={'url(#fill' + i + ')'} />
                  <polyline
                    points={line}
                    stroke={color}
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
            </div>
          </button>
        )
      })}
    </div>
  )
}
export function Movement({ d }: Props) {
  const s = d.sampleNow
  const parts = Object.entries(categories).map(([key, item]) => ({
    ...item,
    key,
    count: d.dist.Counts[key] ?? 0,
  }))
  const choose = (movement: string) =>
    d.focus({ ...d.filter, device: undefined, movement }, undefined, undefined, 'groups')
  return (
    <Card title="Przemieszczenie netto" action={<span className="subtle">{boundary(s.HourMS)}</span>}>
      <div className="distribution">
        <svg viewBox="0 0 110 110" aria-label="Udziały przemieszczeń">
          <circle cx="55" cy="55" r="44" stroke="var(--color-muted)" strokeWidth="13" fill="none" />
          {parts.map(({ count, color, key, label }, i) => {
            const length = (count / Math.max(1, s.Total)) * 100
            const offset = (parts.slice(0, i).reduce((a, p) => a + p.count, 0) / Math.max(1, s.Total)) * 100
            return (
              count > 0 && (
                <circle
                  key={key}
                  transform="rotate(-90 55 55)"
                  cx="55"
                  cy="55"
                  r="44"
                  fill="none"
                  pathLength="100"
                  stroke={color}
                  strokeWidth="13"
                  strokeDasharray={Math.max(length * 0.8, length - 0.65) + ' 100'}
                  strokeDashoffset={-offset}
                  className="cursor-pointer hover:opacity-75"
                  onClick={() => choose(key)}
                >
                  <title>
                    {label} · {count}
                  </title>
                </circle>
              )
            )
          })}
          <text x="55" y="55" textAnchor="middle" fill="currentColor" fontSize="19" fontWeight="600">
            {pct(s.Classified ? s.Moving / s.Classified : null)}
          </text>
          <text x="55" y="69" textAnchor="middle" fill="var(--color-muted-foreground)" fontSize="9">
            ≥100 m¹
          </text>
        </svg>
        <div className="flex-1">
          {parts.map(({ count, color, key, label }) => (
            <button
              key={key}
              className="flex items-center gap-2 w-full py-2 hover:text-primary"
              disabled={!count}
              onClick={() => choose(key)}
            >
              <i style={{ background: color }} />
              {label}
              <b className="ml-auto">{s.Total < 0 ? '—' : count}</b>
            </button>
          ))}
        </div>
      </div>
      <p className="subtle text-[11px]">¹ Wśród sklasyfikowanych. Pierścień obejmuje wszystkie telefony. Odległość między skrajnymi pomiarami GPS nie określa długości trasy ani czasu aktywności.</p>
    </Card>
  )
}
export function Bars({ rows, select }: { rows: [string, number][]; select: (key: string) => void }) {
  const peak = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <div className="bars">
      {rows.map(([name, count]) => (
        <button key={name} onClick={() => select(name)}>
          <span className="truncate">{name}</span>
          <span className="h-1.5 rounded bg-muted">
            <span className="block h-full bg-primary rounded" style={{ width: (100 * count) / peak + '%' }} />
          </span>
          <b>{count}</b>
        </button>
      ))}
      {!rows.length && <p className="subtle">Brak wyników w tym zakresie.</p>}
    </div>
  )
}
export function Regions({ d, all = false }: Props & { all?: boolean }) {
  return (
    <Card
      title={d.restricted ? 'Osoby · okres' : 'Telefony · godzina'}
      action={!all && <Jump onClick={() => d.navigate('places')}>Wszystkie</Jump>}
    >
      <p className="subtle text-[11px]">Rejon przybliżony według najbliższego punktu odniesienia.</p>
      <Bars
        rows={ranked(d.restricted ? d.data.Regions : d.dist.Areas).slice(0, all ? undefined : 5)}
        select={(region) =>
          d.focus({ ...d.filter, device: undefined, region }, undefined, undefined, 'groups')
        }
      />
    </Card>
  )
}
export function Flows({ d, all = false }: Props & { all?: boolean }) {
  const routes = d.data.Routes
  return (
    <Card
      title="Przepływy · okres"
      action={!all && <Jump onClick={() => d.navigate('flows')}>Wszystkie</Jump>}
    >
      <div className="flows">
        <div>
          <span>Początek</span>
          <span />
          <span>Cel</span>
          <span>Netto</span>
          <span>Przejścia</span>
        </div>
        {routes.slice(0, all ? undefined : 3).map((r) => (
          <button
            key={r.From + r.To + r.Movement}
            onClick={() =>
              d.focus(
                { ...d.filter, device: undefined, origin: r.From, region: r.To, movement: r.Movement },
                undefined,
                undefined,
                'groups',
              )
            }
          >
            <span>{r.From}</span>
            <span className="route">
              <span style={{ width: (100 * r.Count) / routes[0].Count + '%' }} />
            </span>
            <span>{r.To}</span>
            <span>
              <i style={{ background: categories[r.Movement].color }} /> {categories[r.Movement].label}
            </span>
            <b>{r.Count}</b>
          </button>
        ))}
      </div>
      {!routes.length && (
        <p className="subtle">Brak powtarzalnych przejść między rejonami. Poszerz zakres czasu.</p>
      )}
    </Card>
  )
}
export function Forecast({ d }: Props) {
  const { sampleNow: s, data } = d
  const spikes = d.series.filter((v) => v.P != null && v.P <= 0.05)
  return (
    <Card title="Prognoza ≥100 m netto" action={<ChartColumn size={16} />}>
      <div className="space-y-3">
        <Stat label={d.restricted ? "Prognoza / osoby" : "Prognoza / telefony"}>
          {number(s.Forecast, 1)} / {s.Classified ? s.Moving : '—'}
        </Stat>
        <Stat label={'P10–P90 · ' + s.N + ' dni'}>
          {number(s.Low)} – {number(s.High)}
        </Stat>
        <Stat label={'MAE · ' + data.Cases + ' godzin'}>{number(data.MAE, 2)}</Stat>
        <Stat label={'r z wczoraj · pary ' + data.Pairs}>{number(data.Correlation, 2)}</Stat>
        <h2 className="flex items-center gap-2">
          <TriangleAlert size={15} />
          Górne 5% · ranga historyczna
        </h2>
        <p className="subtle text-[11px]">Tylko godziny ze sklasyfikowanymi obserwacjami. Średnia i P10–P90 z tej godziny w poprzednich 28 dniach (min. 7). MAE i r dotyczą zakresu. Rangi są opisowe, bez korekty wielu porównań.</p>
        {spikes.map((v) => (
          <Row
            key={v.HourMS}
            title={date(v.HourMS) + ' · ' + boundary(v.HourMS)}
            value={pct(v.P)}
            onClick={() => d.seek(v.HourMS)}
          />
        ))}
        {!spikes.length && (
          <p className="subtle">
            {d.series.some((v) => v.N >= 19) ? 'Brak rang ≤5%.' : 'Za krótka historia do oceny.'}
          </p>
        )}
      </div>
    </Card>
  )
}
export function Locations({ d, all = false }: Props & { all?: boolean }) {
  return (
    <Card
      title="Popularne miejsca"
      action={!all && <Jump onClick={() => d.navigate('places')}>Wszystkie</Jump>}
    >
      <p className="subtle text-[11px]">Telefonogodziny w pobliżu · wybrany okres</p>
      {ranked(d.data.Visits)
        .slice(0, all ? undefined : 5)
        .map(([id, count]) => (
          <Row
            key={id}
            title={
              <span className="flex items-center gap-2">
                <MapPin size={14} className="text-primary shrink-0" />
                {places[id].Name}
              </span>
            }
            value={number(count)}
            onClick={() => d.focus({ ...d.filter, device: undefined, place: id }, undefined, undefined, 'links')}
          />
        ))}
      {!Object.keys(d.data.Visits).length && <p className="subtle">Brak postojów blisko punktów OSM.</p>}
    </Card>
  )
}
export function Ages({ d }: Props) {
  const rows = ranked(d.data.Related)
  return (
    <Card title="Grupy wieku">
      <Bars
        rows={rows.map(([k, n]) => [cohorts[k].Name, n])}
        select={(name) =>
          d.focus(
            { ...d.filter, device: undefined, cohort: rows.find(([k]) => cohorts[k].Name === name)![0] },
            undefined,
            undefined,
            'groups',
          )
        }
      />
      <p className="subtle text-[11px] mt-2">
        Osoby w okresie · min. {workspace.minimum}. Przedziały mogą się pokrywać.
      </p>
    </Card>
  )
}
function Preview({ d }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.setTransform(2, 0, 0, 2, 0, 0)
    const frame = viewport({ ...d.camera, z: Math.max(d.camera.z, 1.65) }, 300, 130, d.dark)
    drawBase(ctx, frame)
    if (d.filter.place) {
      const p = places[d.filter.place]
      const [x, y] = frame.project([p.Lon, p.Lat])
      ctx.beginPath()
      ctx.arc(x, y, 6, 0, Math.PI * 2)
      ctx.fillStyle = '#ffb555'
      ctx.fill()
    }
    for (const c of d.dist.Clusters) {
      const [x, y] = frame.screen([c.X, -c.Y])
      ctx.beginPath()
      ctx.arc(x, y, 2 + Math.sqrt(c.Total), 0, Math.PI * 2)
      ctx.fillStyle = '#729affdd'
      ctx.fill()
      ctx.strokeStyle = '#c1d5ff'
      ctx.stroke()
    }
  }, [d.camera, d.dark, d.dist])
  return (
    <button className="relative w-full overflow-hidden rounded-lg border" onClick={() => d.navigate('map')}>
      <canvas ref={ref} width={600} height={260} className="w-full" />
      <span className="absolute bottom-1 left-1 bg-card/90 px-1 rounded text-[9px]">© OpenStreetMap</span>
      <span className="absolute top-2 right-2 bg-card p-1 rounded">
        <ArrowUpRight size={14} />
      </span>
      <span className="sr-only">Otwórz mapę</span>
    </button>
  )
}
export function kind(f: Filter) {
  return f.place
    ? 'Lokalizacja'
    : f.region || f.cells
      ? 'Rejon'
      : f.cohort || f.movement
        ? 'Grupa'
        : 'Populacja'
}
export function ActivityView({ d }: Props) {
  const { filter: f, sampleNow: s } = d
  const place = f.place && places[f.place]
  return (
    <>
      <section className="section">
        <div className="flex items-center gap-3">
          <span className="avatar">{place ? <MapPin /> : f.region ? <Radio /> : <Users />}</span>
          <div>
            <h2 className="text-base">{label(f)}</h2>
            <p className="subtle">
              {kind(f)} · {period(d.slot)}
            </p>
          </div>
        </div>
        {!d.restricted && <Preview d={d} />}
        {place && (
          <p className="subtle">
            <a
              className="text-primary"
              href={'https://www.openstreetmap.org/' + place.ID}
              target="_blank"
              rel="noopener"
            >
              {place.Kind} · OSM ↗
            </a>{' '}
            · ≥ 5 min w promieniu 80 m. Bliskość nie potwierdza wizyty w budynku.
          </p>
        )}
        <Stat label={d.restricted ? "Właściciele w godzinie" : "Telefony w godzinie"}>{s.Total < 0 ? '—' : s.Total}</Stat>
        <Stat label="≥100 m / sklasyfikowane">{pct(s.Classified ? s.Moving / s.Classified : null)}</Stat>
        <Stat label="Wczoraj o tej porze">{number(s.Previous)}</Stat>
        <Stat label={d.restricted ? "Osobogodziny · okres" : "Telefonogodziny · okres"}>{d.series.some((v) => v.Total >= 0) ? number(d.data.Hours) : '—'}</Stat>
        {manifest && !d.restricted && (
          <button className="action" onClick={() => d.navigate('people')}>
            <Users size={15} />
            Zobacz osoby
            <ChevronRight size={14} />
          </button>
        )}
      </section>
      {manifest && !place && !d.restricted && <Locations d={d} />}
      {manifest && <Ages d={d} />}
      <Forecast d={d} />
      {manifest && !d.restricted && (
        <button className="action m-4" onClick={() => d.navigate('flows')}>
          <Route size={15} />
          Przepływy
        </button>
      )}
    </>
  )
}
