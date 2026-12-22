import { useMemo } from 'react'
import {
  ArrowUpRight,
  MapPin,
  Users,
  Clock3,
  type LucideIcon,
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
import { PlaceIcon, Row, Stat } from '../components/Details'
import { label } from '../components/Relations'
import { Help } from '../components/Help'
import type { ReactNode } from 'react'
type Props = { d: Dashboard }
export const ranked = (counts: Record<string, number>) => Object.entries(counts).sort((a, b) => b[1] - a[1])
export function Card({
  title,
  icon: Icon,
  action,
  help,
  children,
}: {
  icon?: LucideIcon
  title: string
  action?: ReactNode
  help: string
  children: ReactNode
}) {
  return (
    <section className="card">
      <h2 className="between">
        <span className="flex items-center gap-2">
          {Icon && <Icon size={16} />} {title}
        </span>
        <span className="flex items-center gap-1">
          {action}
          <Help name={title.toLowerCase()}>{help}</Help>
        </span>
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
  const available = useMemo(() => d.series.filter((v) => v.Total >= 0).length, [d.series])
  const metrics = [
    [
      d.restricted ? 'Osoby w godzinie' : 'Telefony z pomiarem',
      s.Total,
      Users,
      undefined,
      d.restricted
        ? 'Właściciel z co najmniej jednym pasującym telefonem liczy się raz w godzinie. Kreska oznacza brak lub ukryty wynik.'
        : 'Każdy widoczny telefon z pomiarem liczymy raz w wybranej godzinie. Mianownik to cały katalog symulacji.',
    ],
    [
      'Rejony',
      Object.keys(d.restricted ? d.data.Regions : dist.Areas).length,
      MapPinned,
      'regions',
      d.restricted
        ? 'Liczba widocznych rejonów w okresie. Ta sama osoba może pojawić się w kilku rejonach.'
        : 'Liczba przybliżonych rejonów zajętych według ostatniego pomiaru telefonu w tej godzinie.',
    ],
    [
      'Skupiska',
      dist.Clusters.length,
      Layers,
      'clusters',
      d.restricted
        ? 'Ochrona grup wieku wyklucza wybór pól i skupisk.'
        : 'Liczba skupisk w godzinie · ' +
          dist.Clusters.length +
          '. Sąsiadujące zajęte pola 250 × 250 m tworzą jeden obszar, także gdy stykają się narożnikami. Skupisko może obejmować kilka rejonów.',
    ],
    [
      'Dostępne godziny',
      available,
      Clock3,
      undefined,
      'Godziny z widocznym wynikiem podzielone przez wszystkie godziny zakresu. Brak wyniku nie jest zerem.',
    ],
  ] as const
  return (
    <section className="metrics">
      {metrics.map(([name, value, Icon, layer, help], i) => {
        const blocked = d.restricted && i === 2
        const period = i === 3 || (d.restricted && i === 1)
        const content = (
          <>
            <span className="flex items-center gap-2">
              <Icon size={15} />
              {name}
            </span>
            <span className="metric-value">
              <strong>
                {blocked || (!period && s.Total < 0) || (d.restricted && i === 1 && !value)
                  ? '—'
                  : number(value)}
              </strong>
              {i === 3
                ? '/ ' + d.series.length
                : i === 0 &&
                    phones.length &&
                    !d.discovery.useGroup &&
                    !d.restricted &&
                    !Object.values(d.filter).some(Boolean)
                  ? '/ ' + phones.length
                  : ''}
              <small>{blocked ? 'Niedostępne' : period ? 'Cały okres' : boundary(s.HourMS)}</small>
            </span>
          </>
        )
        return (
          <div key={name}>
            {layer && !blocked ? (
              <button aria-pressed={d.layer === layer} onClick={() => d.changeLayer(layer)}>
                {content}
              </button>
            ) : (
              <div>{content}</div>
            )}
            <Help name={name.toLowerCase()}>{help}</Help>
          </div>
        )
      })}
    </section>
  )
}
export function Movement({ d }: Props) {
  const s = d.sampleNow
  const parts = Object.entries(categories).map(([key, item]) => ({
    ...item,
    key,
    count: d.dist.Counts[key] ?? 0,
  }))
  const choose = (movement: string) => d.applyFilter({ movement })
  return (
    <Card
      help="Telefon trafia do jednej klasy według skrajnych próbek w godzinie. Odstęp poniżej 30 min oznacza brak pełnej klasyfikacji. Środek pokazuje procent wśród sklasyfikowanych."
      title="Przemieszczenie netto"
      action={<span className="subtle">{boundary(s.HourMS)}</span>}
    >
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
              title={'Filtruj ruch · ' + label}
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
      <p className="subtle text-[11px]">
        ¹ Wśród sklasyfikowanych. Pierścień obejmuje wszystkie telefony. Odległość między skrajnymi pomiarami
        GPS nie określa długości trasy ani czasu aktywności.
      </p>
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
export function Flows({ d, all = false }: Props & { all?: boolean }) {
  const routes =
    all && d.section !== 'Wszystkie'
      ? d.data.Routes.filter((r) => categories[r.Movement].label === d.section)
      : d.data.Routes
  return (
    <Card
      icon={Route}
      title="Przejścia między rejonami · cały okres"
      help="Liczymy przejścia telefonów między różnymi rejonami w godzinach z przemieszczeniem netto od 100 m. Jeden telefon może wystąpić wielokrotnie. Kliknięcie przenosi filtry do przeglądu."
      action={!all && <Jump onClick={() => d.navigate('flows')}>Wszystkie</Jump>}
    >
      <p className="subtle mb-3">
        Malejąco według liczby przejść · ten sam telefon może wystąpić wiele razy. Wybierz wiersz, aby
        filtrować przegląd.
      </p>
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
            onClick={() => d.applyFilter({ origin: r.From, region: r.To, movement: r.Movement }, 'overview')}
          >
            <span>{r.From}</span>
            <span className="text-primary" aria-label="do">
              →
            </span>
            <span>{r.To}</span>
            <span>
              <i style={{ background: categories[r.Movement].color }} /> {categories[r.Movement].label}
            </span>
            <b className="flex items-center justify-end gap-3">
              <span className="bg-muted h-1.5 flex-1">
                <span
                  className="block h-full bg-primary"
                  style={{ width: (100 * r.Count) / routes[0].Count + '%' }}
                />
              </span>
              <span className="min-w-8">{number(r.Count)}</span>
            </b>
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
  const scale = Math.max(s.Moving, s.High ?? 0, s.Forecast ?? 0, 1)
  const spikes = useMemo(() => d.series.filter((v) => v.P != null && v.P <= 0.05), [d.series])
  return (
    <Card
      icon={ChartColumn}
      title="Przemieszczenie netto ≥100 m"
      help="Obserwacja to liczba sklasyfikowanych telefonów lub osób z ruchem ≥100 m w godzinie. Prognoza to średnia dla tej godziny z poprzednich 28 dni, minimum 7. P10 i P90 to percentyle historii."
      action={
        <Jump
          onClick={() => {
            if (d.view !== 'groups') d.navigate('forecast')
            d.setExpanded(true)
          }}
        >
          Historia
        </Jump>
      }
    >
      <div className="space-y-3">
        {s.Forecast != null && s.High != null && s.Low != null && (
          <>
            <div className="between">
              <span>Obserwacja · {boundary(s.HourMS)}</span>
              <strong className="text-2xl" style={{ color: 'var(--mobility)' }}>
                {s.Moving}
              </strong>
            </div>
            <div className="baseline relative my-4 h-3 bg-muted">
              <div
                className="absolute h-full min-w-px"
                style={{
                  background: 'var(--deviation)',
                  opacity: 0.55,
                  left: (100 * s.Low) / scale + '%',
                  width: (100 * (s.High - s.Low)) / scale + '%',
                }}
              />
              <i
                className="absolute -top-1 h-5 w-0.5 rounded-none bg-primary"
                style={{ left: (100 * s.Forecast) / scale + '%' }}
              />
              <i
                className="absolute size-3 -translate-x-1/2"
                style={{ left: (100 * s.Moving) / scale + '%', background: 'var(--mobility)' }}
              />
            </div>
            <div className="between subtle">
              <span>0</span>
              <span>
                <i className="bg-primary" /> Prognoza · <i style={{ background: 'var(--deviation)' }} />{' '}
                P10–P90
              </span>
              <span>{scale}</span>
            </div>
          </>
        )}
        <Stat label={d.restricted ? 'Prognoza · osoby' : 'Prognoza · telefony'}>{number(s.Forecast, 1)}</Stat>
        {s.Forecast == null && <Stat label="Obserwacja">{s.Classified ? s.Moving : '—'}</Stat>}
        <Stat label={s.Total < 0 ? 'Historia niedostępna' : 'P10–P90 · ' + s.N + ' dni'}>
          {number(s.Low)} – {number(s.High)}
        </Stat>
        <details>
          <summary>Dokładność i korelacja</summary>
          <Stat label={'MAE · ' + data.Cases + ' godzin'}>{number(data.MAE, 2)}</Stat>
          <Stat label={'r z wczoraj · pary ' + data.Pairs}>{number(data.Correlation, 2)}</Stat>
        </details>
        <h2 className="flex items-center gap-2">
          <TriangleAlert size={15} />
          Górne 5% · ranga historyczna
          <Help name="rangę historyczną">
            Do liczby wcześniejszych obserwacji co najmniej tak wysokich dodajemy 1 i dzielimy przez liczbę
            próbek powiększoną o 1. Próg 5% jest opisowy.
          </Help>
        </h2>
        <p className="subtle text-[11px]">
          Tylko godziny ze sklasyfikowanymi obserwacjami. Średnia i P10–P90 z tej godziny w poprzednich 28
          dniach (min. 7). MAE i r dotyczą zakresu. Percentyle nie są przedziałem predykcji. Rangi są opisowe,
          bez korekty wielu porównań.
        </p>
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
  const category = d.query.get('category') ?? ''
  const { rows, kinds, total } = useMemo(() => {
    const rows = ranked(d.data.Visits)
    const counts: Record<string, number> = {}
    let total = 0
    for (const [id, count] of rows) {
      const kind = places[id].Kind
      counts[kind] = (counts[kind] ?? 0) + count
      total += count
    }
    return { rows, kinds: ranked(counts), total }
  }, [d.data])
  const active = kinds.some(([kind]) => kind === category) ? category : ''

  return (
    <Card
      icon={MapPin}
      title="Obecność w pobliżu miejsc"
      help="Telefonogodziny w wybranym okresie z postojem przez co najmniej 5 min w promieniu 80 m od punktu OSM. Bliskość nie potwierdza wizyty w budynku."
      action={!all && <Jump onClick={() => d.navigate('places')}>Wszystkie</Jump>}
    >
      <p className="subtle text-[11px]">Telefonogodziny w okresie · bliskość nie potwierdza wejścia</p>
      {total > 0 && !d.phone && (
        <>
          <div className="flex gap-0.5 h-3 rounded overflow-hidden mt-3" aria-hidden>
            {kinds.map(([kind, count], i) => (
              <div key={kind} style={{ flex: count, background: 'var(--geo)', opacity: 1 - i * 0.15 }} />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 py-2 border-b">
            {kinds.map(([kind, count], i) => (
              <button
                key={kind}
                aria-pressed={kind === active}
                className="text-[11px] aria-pressed:underline"
                title={number(count) + ' telefonogodz.'}
                onClick={() => d.update({ category: kind === active ? undefined : kind })}
              >
                <i style={{ background: 'var(--geo)', opacity: 1 - i * 0.15 }} /> {kind} {pct(count / total)}
              </button>
            ))}
          </div>
        </>
      )}
      {rows
        .filter(([id]) => !active || d.phone || places[id].Kind === active)
        .slice(0, all ? undefined : 5)
        .map(([id, count]) => (
          <Row
            key={id}
            title={
              <span className="flex items-center gap-2">
                <PlaceIcon kind={places[id].Kind} />
                {places[id].Name}
              </span>
            }
            value={number(count)}
            onClick={() => d.applyFilter({ place: id }, 'links')}
          />
        ))}
      {!Object.keys(d.data.Visits).length && <p className="subtle">Brak postojów blisko punktów OSM.</p>}
    </Card>
  )
}
export function Ages({ d }: Props) {
  const rows = ranked(d.data.Related)
  return (
    <Card
      icon={Users}
      title="Grupy wieku"
      help="Każdego właściciela liczymy raz w danym paśmie wieku w okresie. Pasma nakładają się. Małe grupy mogą być ukryte."
    >
      <Bars
        rows={rows.map(([k, n]) => [cohorts[k].Name, n])}
        select={(name) =>
          d.focus(
            { ...d.filter, device: undefined, cohort: rows.find(([k]) => cohorts[k].Name === name)![0] },
            undefined,
            undefined,
            'overview',
          )
        }
      />
      <p className="subtle text-[11px] mt-2">
        Osoby w okresie · min. {workspace.minimum}. Przedziały mogą się pokrywać.
      </p>
    </Card>
  )
}
export function kind(f: Filter) {
  return f.place
    ? 'Miejsce OSM'
    : f.cells
      ? 'Pola'
      : f.region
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
            <h2 className="between">
              {label(f)}
              <Help name="aktywność">
                Każdy telefon lub właściciel w grupie wieku liczy się raz w godzinie. Suma godzin może
                obejmować ten sam obiekt wielokrotnie.
              </Help>
            </h2>
            <p className="subtle">
              {kind(f)} · {date(s.HourMS)} · {period(d.slot)}
            </p>
          </div>
        </div>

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
        <Stat label={d.restricted ? 'Właściciele w godzinie' : 'Telefony w godzinie'}>
          {s.Total < 0 ? '—' : s.Total}
        </Stat>
        <Stat label="≥100 m / sklasyfikowane">{pct(s.Classified ? s.Moving / s.Classified : null)}</Stat>
        <Stat label="Wczoraj o tej porze">{number(s.Previous)}</Stat>
        <Stat label={d.restricted ? 'Osobogodziny · okres' : 'Telefonogodziny · okres'}>
          {d.series.some((v) => v.Total >= 0) ? number(d.data.Hours) : '—'}
        </Stat>
        {manifest && !d.restricted && (
          <button className="action" onClick={() => d.navigate('people')}>
            <Users size={15} />
            Zobacz osoby
            <ChevronRight size={14} />
          </button>
        )}
      </section>
      <section className="section">
        <h3 className="between">
          Jakość obserwacji
          <Help name="jakość obserwacji">
            Liczba godzin z co najmniej jedną pełną klasyfikacją w zakresie. Niepełne pomiary są wyłączane z
            odsetka ruchu.
          </Help>
        </h3>
        <Stat label="Godziny z klasyfikacją">
          {d.series.filter((v) => v.Classified > 0).length} / {d.series.length}
        </Stat>
        <Stat label="Bez klasyfikacji w godzinie">{s.Total < 0 ? '—' : s.Total - s.Classified}</Stat>
        <p className="subtle">
          Klasyfikacja wymaga pomiarów oddalonych w czasie o min. 30 min. Luka nie oznacza bezruchu.
        </p>
        <button className="action" onClick={() => d.navigate('forecast')}>
          <ChartColumn size={15} />
          Tło historyczne
        </button>
      </section>
      {manifest && !d.restricted && <Ages d={d} />}
      {manifest && !d.restricted && (
        <button className="action m-4" onClick={() => d.navigate('flows')}>
          <Route size={15} />
          Przepływy
        </button>
      )}
    </>
  )
}
