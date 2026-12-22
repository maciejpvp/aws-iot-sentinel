import { Discovered } from './Discovery'
import { Popover } from 'radix-ui'
import { Combobox } from '../components/ui/Combobox'
import { Sections } from '../components/Sections'
import { Help } from '../components/Help'
import { ActivitySummary, Measure } from './PopulationActivity'
import { axes, metrics, allVisits, segmentName } from '../lib/activity'
import { useState } from 'react'
import {
  Plus,
  Trash2,
  Ellipsis,
  ChevronRight,
  ArrowLeft,
  SlidersHorizontal,
  Copy,
  ArrowLeftRight,
} from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import { schema, regions } from '../hooks/useGroups'
import { activityFields, fields, operators, type Rule, type Block, type Group } from '../lib/groups'
import { workspace, categories, number, pct, time, type Analysis } from '../lib/release'
import { compareHours } from '../lib/windows'
import { GroupStats } from './GroupStats'
import { MapView } from './MapView'
import { topics, activityShare } from '../lib/groupStats'
import { Card, Forecast } from './ActivityView'
import { Weekly } from './Explore'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'

type Props = { d: Dashboard }
const weekdays = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela']
const options = {
  category: schema?.fields.category ?? [],
  day_type: schema?.fields.day_type ?? [],
  day_period: schema?.fields.day_period ?? [],
  area: schema?.fields.area ?? [],
  weekday_name: schema?.fields.weekday_name ?? [],
  movement: Object.keys(categories),
  region: regions,
  local_hour: Array.from({ length: 24 }, (_, i) => i),
  iso_day: weekdays.map((_, i) => i + 1),
}
function format(field: Rule['field'], value: string | number) {
  switch (field) {
    case 'movement':
      return categories[value].label
    case 'category':
    case 'day_type':
    case 'day_period':
    case 'weekday_name':
    case 'area':
    case 'region':
      return String(value)
    case 'local_hour':
      return value + ':00'
    case 'iso_day':
      return weekdays[+value - 1]
  }
}
function describe(node: Block | Rule): string {
  if ('field' in node && node.field === 'category' && node.value === 'Wszystkie')
    return 'Wszystkie kategorie miejsc'
  if ('field' in node && node.field === 'local_hour' && node.op === '>=' && node.value === 0)
    return 'Wszystkie godziny'
  if ('children' in node)
    return node.children.length === 1
      ? describe(node.children[0])
      : '(' + node.children.map(describe).join(node.op === 'AND' ? ' i ' : ' lub ') + ')'
  return fields[node.field] + ' ' + (node.op === '<>' ? '≠' : node.op) + ' ' + format(node.field, node.value)
}
function Editor({
  node,
  change,
  segment,
  depth = 0,
}: {
  segment?: string
  node: Block
  change: (b: Block) => void
  depth?: number
}) {
  const semantic = !!segment
  function suggested(field: Rule['field'], value: string | number) {
    if (segment) return !!schema!.segments[segment].Available?.[value]
    return field === 'region' || field === 'movement'
      ? Object.hasOwn(workspace.dimensions?.[field] ?? {}, value)
      : true
  }
  function first(field: Rule['field']): Rule {
    if (field !== 'local_hour' && field !== 'iso_day') {
      const values = options[field]
      return { field, op: '=', value: values.find((v) => suggested(field, v)) ?? values[0] }
    }
    return { field, op: '=', value: options[field][0] }
  }
  const children = node.children
  const available = Object.keys(fields).filter((k) => Object.hasOwn(activityFields, k) === semantic)
  const unused = (available as Rule['field'][]).find(
    (field) => !children.some((c) => 'field' in c && c.field === field),
  )
  const append = (child: Block | Rule) => change({ ...node, children: [...children, child] })
  return (
    <fieldset aria-label={depth ? 'Podgrupa' : 'Warunki grupy'} className="rule-block min-w-0 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="segments">
          {(['AND', 'OR'] as const).map((op) => (
            <button key={op} aria-pressed={node.op === op} onClick={() => change({ ...node, op })}>
              {op}
            </button>
          ))}
        </div>
        <span className="subtle">{node.op === 'AND' ? 'Wszystkie warunki' : 'Dowolny warunek'}</span>
      </div>
      {children.map((child, i) => {
        const replace = (next: Block | Rule) => change({ ...node, children: children.with(i, next) })
        return (
          <div key={i} className="flex gap-1 items-start">
            {'children' in child ? (
              <Editor segment={segment} node={child} change={replace} depth={depth + 1} />
            ) : (
              <div className="rule-row">
                <Combobox
                  aria-label="Wymiar"
                  value={child.field}
                  onValueChange={(next) => replace(first(next as Rule['field']))}
                  options={Object.entries(fields)
                    .filter(([k]) => available.includes(k))
                    .map(([value, label]) => ({ value, label }))}
                />
                <Combobox
                  aria-label="Operator"
                  value={child.op}
                  onValueChange={(next) => replace({ ...child, op: next } as Rule)}
                  options={operators(child.field)
                    .filter((op) => child.value !== 'Wszystkie' || op === '=')
                    .map((value) => ({ value, label: value === '<>' ? '≠' : value }))}
                />
                <Combobox
                  aria-label="Wartość"
                  value={child.value}
                  onValueChange={(next) =>
                    replace({
                      ...child,
                      op: next === 'Wszystkie' ? '=' : child.op,
                      value: typeof child.value === 'string' ? next : +next,
                    } as Rule)
                  }
                  options={options[child.field]
                    .toSorted((a, b) => +suggested(child.field, b) - +suggested(child.field, a))
                    .map((value) => ({
                      value,
                      label:
                        format(child.field, value) + (suggested(child.field, value) ? '' : ' · brak danych'),
                    }))}
                />
              </div>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Usuń warunek"
              disabled={children.length === 1}
              onClick={() => change({ ...node, children: children.filter((_, j) => i !== j) })}
            >
              <Trash2 />
            </Button>
          </div>
        )
      })}
      <div className="flex gap-1 flex-wrap">
        <Button
          size="sm"
          variant="outline"
          onClick={() => append(first(unused ?? (semantic ? 'category' : 'movement')))}
        >
          <Plus />
          Warunek
        </Button>
        {depth < 4 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => append({ op: 'OR', children: [first(semantic ? 'day_type' : 'region')] })}
          >
            <Plus />
            Podgrupa
          </Button>
        )}
      </div>
    </fieldset>
  )
}

function LoadState({ d }: Props) {
  const g = d.groups
  if (g.blocked)
    return (
      <p role="status">
        Poranki i parki wymagają wszystkich wizyt. Usuń warunki lub wybierz inną miarę, by obliczyć raport.
      </p>
    )
  if (g.invalid) return <p role="alert">Uprość grupę do 64 warunków i bloków łącznie.</p>
  return g.error ? (
    <p role="alert">
      Nie udało się pobrać danych.{' '}
      <button className="jump" onClick={g.retry}>
        Ponów
      </button>
    </p>
  ) : (
    <p role="status">Obliczanie…</p>
  )
}
function Builder({ d }: Props) {
  const g = d.groups
  const { draft, setDraft, blank } = g
  const result = g.results?.[0]
  const rows = result?.Series.filter((r) => r.Total > 0) ?? []
  const now = result?.Series[d.slot - d.lo]
  return (
    <div className="duo items-start">
      <Card
        help="Warunki opisują zbiór dla wybranego okresu. AND wymaga wszystkich warunków, OR dowolnego. Zapis obejmuje definicję bez wyników."
        title={draft.id ? 'Edytuj grupę' : 'Nowa grupa'}
        icon={SlidersHorizontal}
      >
        <div className="space-y-4">
          <Input
            aria-label="Nazwa grupy"
            placeholder="Nazwa grupy"
            maxLength={60}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          {draft.name.trim() && g.nameError && <p role="alert">Ta nazwa jest już zajęta.</p>}
          {g.semantic && (
            <label className="block">
              Segment populacji
              <Combobox
                className="field"
                aria-label="Segment populacji"
                value={draft.segment ?? ''}
                onValueChange={(next) => setDraft({ ...draft, segment: next })}
                options={Object.entries(axes).flatMap(([axis, group]) =>
                  Object.entries(schema!.segments)
                    .filter(([, s]) => s.Axis === axis)
                    .map(([value, s]) => ({
                      value,
                      group,
                      label: segmentName(s) + ' · ' + s.Size + ' osób',
                    })),
                )}
              />
            </label>
          )}
          <Editor segment={draft.segment} node={draft.root} change={(root) => setDraft({ ...draft, root })} />
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!g.canSave}
              onClick={() => {
                g.save()
                d.setTab('Grupy')
              }}
            >
              Zapisz grupę
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(blank)
                d.setTab('Grupy')
              }}
            >
              Anuluj
            </Button>
          </div>
        </div>
      </Card>
      {g.semantic ? (
        <div className="stack">
          <div className="card">
            <Measure d={d} />
          </div>
          {g.reports ? (
            <>
              <ActivitySummary d={d} />
              <details className="card">
                <summary>SQL · Athena</summary>
                <pre className="whitespace-pre-wrap text-xs break-words">{g.reports[0].SQL}</pre>
              </details>
            </>
          ) : (
            <LoadState d={d} />
          )}
        </div>
      ) : (
        <Card
          help="Widoczne telefony w godzinie oraz suma telefonogodzin w wybranym okresie. Małe klasy są pomijane."
          title="Podgląd grupy"
          action={<span className="subtle">{time(d.now)}</span>}
        >
          {result && now ? (
            <div aria-live="polite">
              <strong className="text-3xl">{now.Total >= 0 ? number(now.Total) : '—'}</strong> telefonów w tej
              godzinie
              <p className="my-2">
                {rows.length ? number(rows.reduce((n, r) => n + r.Total, 0)) : '—'} telefonogodzin ·{' '}
                {rows.length} / {result.Series.length} godz. z wynikiem
              </p>
              {!rows.length && <p>Brak danych lub wynik ukryty.</p>}
              <details>
                <summary>SQL · Athena</summary>
                <pre className="text-xs whitespace-pre-wrap break-words p-3 bg-muted rounded">
                  {result.SQL}
                </pre>
              </details>
            </div>
          ) : (
            <LoadState d={d} />
          )}
        </Card>
      )}
    </div>
  )
}

const colors = ['var(--mobility)', 'var(--geo)']
function Charts({ d, series }: { d: Dashboard; series: Analysis['Series'][] }) {
  const totals = compareHours(series[0], series[1])
  const count = series[0].filter((r) => r.Classified > 0).length
  if (!count)
    return (
      <Card
        help="Porównujemy tylko godziny z pełną klasyfikacją po obu stronach w zaznaczonym okresie."
        title="Brak wspólnych godzin"
      >
        <p>Zmień zakres czasu lub grupę. Pomijamy godziny bez klasyfikacji lub z ukrytym wynikiem.</p>
      </Card>
    )
  const rates = totals.map((t) => t.moving / t.total)
  const delta = 100 * (rates[0] - rates[1])
  return (
    <>
      <Card
        title="Przemieszczenie ≥ 100 m netto"
        help="Udział telefonogodzin z ruchem od 100 m wśród sklasyfikowanych w godzinach wspólnych dla A i B. Różnica w punktach procentowych."
        action={
          <span>
            {count} / {d.series.length} godz.
          </span>
        }
      >
        <div className="duo">
          <div className="space-y-3">
            {rates.map((rate, i) => (
              <div key={i}>
                <div className="between flex-wrap">
                  <b>
                    {i ? 'B' : 'A'} · {pct(rate)}
                  </b>
                  <span className="subtle">
                    {number(totals[i].moving)} / {number(totals[i].total)} tel.·h
                  </span>
                </div>
                <div className="mt-1 h-3 bg-muted rounded">
                  <div
                    className="rounded h-full"
                    style={{ width: 100 * rate + '%', background: colors[i] }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-around gap-3 flex-wrap">
            <div>
              <h3>Różnica A − B</h3>
              <strong className="text-2xl">
                {delta > 0 ? '+' : ''}
                {number(delta, 1)} p.p.
              </strong>
            </div>
            <div>
              <h3>{time(d.now)} · A / B</h3>
              <b className="text-lg">
                {series
                  .map((rows) => {
                    const r = rows[d.slot - d.lo]
                    return pct(r.Classified ? r.Moving / r.Classified : null)
                  })
                  .join(' / ')}
              </b>
            </div>
          </div>
        </div>
        <p className="subtle mt-4">
          Udział w sklasyfikowanych telefonogodzinach. Tylko wspólne godziny. Grupy mogą się pokrywać.
        </p>
      </Card>
      <div className="duo">
        {series.map((rows, i) => (
          <Weekly
            key={i}
            title={(i ? 'B' : 'A') + ' · Rytm tygodnia'}
            color={colors[i]}
            series={rows}
            lo={d.lo}
            slot={d.slot}
            restricted={false}
            seek={d.seek}
          />
        ))}
      </div>
    </>
  )
}
function Comparison({ d }: Props) {
  const { a, b, setIDs, choices, results } = d.groups
  if (!a || !choices.some((g) => d.groups.partners(g).length))
    return <p>Dodaj dwie grupy o tym samym wymiarze populacji.</p>
  return (
    <>
      <div className="card comparison-picker flex items-end gap-2 flex-wrap">
        {[a, b].map((group, i) => (
          <label className="flex-1 min-w-44" key={i}>
            <b style={{ color: colors[i] }}>Grupa {i ? 'B' : 'A'}</b>
            <Combobox
              className="field"
              aria-label={i ? 'Grupa B' : 'Grupa A'}
              value={group?.id ?? ''}
              onValueChange={(next) => {
                setIDs(i ? [a.id, next] : [next, b?.id ?? ''])
                if (!d.groups.semantic) d.setExpanded(true)
              }}
              options={[
                ...(!group ? [{ value: '', label: 'Brak zgodnej grupy' }] : []),
                ...(i ? d.groups.partners(a) : choices).map((c) => ({
                  value: c.id,
                  disabled: !d.groups.partners(c).length,
                  label: c.name,
                })),
              ]}
            />
          </label>
        ))}
        <Button
          variant="outline"
          aria-label="Zamień grupy"
          size="icon"
          disabled={!b}
          onClick={() => b && setIDs([b.id, a.id])}
        >
          <ArrowLeftRight />
        </Button>
        {d.groups.semantic && (
          <label className="flex-1 min-w-48">
            <b>Co porównać?</b>
            <Combobox
              className="field"
              aria-label="Co porównać?"
              value={d.groups.weekly ? d.groups.metric : d.groups.topic}
              onValueChange={(metric) => d.update({ metric, chart: undefined })}
              options={[
                ...Object.entries(topics).map(([value, label]) => ({ value, label, group: 'Analiza grup' })),
                ...Object.entries(metrics).map(([value, [label]]) => ({
                  value,
                  label,
                  group: 'Pełne tygodnie · OSM',
                  disabled: !d.groups.unfiltered && ['parks', 'morning'].includes(value),
                })),
              ]}
            />
          </label>
        )}
      </div>
      {!b ? (
        <p>Wybierz inną grupę A.</p>
      ) : d.groups.semantic ? (
        d.groups.reports ? (
          d.groups.weekly ? (
            <WeeklyReport d={d} />
          ) : (
            <>
              <GroupStats d={d} topic={d.groups.topic} />
              {d.groups.topic === 'all' && <WeeklyReport d={d} />}
            </>
          )
        ) : (
          <LoadState d={d} />
        )
      ) : results ? (
        <Charts d={d} series={results.map((r) => r.Series)} />
      ) : (
        <LoadState d={d} />
      )}
    </>
  )
}
function WeeklyReport({ d }: Props) {
  return (
    <>
      <p className="subtle">
        Pełne tygodnie · zakończone wizyty do 6 godz. w promieniu 80 m od punktu OSM. Bliskość nie potwierdza
        wejścia.
      </p>
      <ActivitySummary d={d} />
    </>
  )
}
function Stats({ d }: Props) {
  const g = d.groups
  const active = g.active!
  const report = g.reports?.[0]
  const data = report?.Overview ?? g.results?.[0]
  const sections: Record<string, string> = g.semantic
    ? {
        map: 'Mapa i ranking',
        weekly: 'Rytm tygodnia',
        motion: 'Przemieszczenia',
        stops: 'Miejsca',
        home: 'Dom',
        trips: 'Przejazdy',
        forecast: 'Prognoza',
        activity: 'Wizyty OSM',
      }
    : { map: 'Mapa i ranking', weekly: 'Rytm tygodnia' }
  const part = d.query.get('part') ?? 'map'
  const available = d.series.filter((s) => s.Total > 0)
  const share = activityShare(d.series)
  const size = report?.Overview?.Routines?.Size
  const sum = available.reduce((total, row) => total + row.Total, 0)
  const full = d.query.has('full') && part === 'map'
  return (
    <>
      {!full && (
        <Sections
          label="Statystyki grupy"
          items={Object.values(sections)}
          value={sections[part] ?? sections.map}
          change={(item) =>
            d.update({
              part: Object.keys(sections).find((key) => sections[key] === item),
              metric: undefined,
              selected: undefined,
              full: undefined,
            })
          }
        />
      )}
      {g.semantic && !allVisits(active.root) && (
        <p className="subtle">
          {describe(active.root)} · osoby z pasującą wizytą w pełnym tygodniu raportowym.
        </p>
      )}
      {g.weekly ? (
        <>
          <Measure d={d} />
          {report ? <WeeklyReport d={d} /> : <LoadState d={d} />}
        </>
      ) : !data ? (
        report ? (
          <>
            <p className="subtle">
              {workspace.group_overview
                ? 'Brak widocznych osób spełniających warunki. Zmień zakres lub reguły.'
                : 'Pełne statystyki i mapa wymagają aktualnego API. Dostępny jest raport tygodniowy.'}
            </p>
            <WeeklyReport d={d} />
          </>
        ) : (
          <LoadState d={d} />
        )
      ) : !g.semantic && !data.Regions && part === 'map' ? (
        <p role="status">
          Mapa urządzeń wymaga aktualnego API. Wybierz zakładkę Rytm tygodnia, aby zobaczyć wykres.
        </p>
      ) : part === 'weekly' ? (
        <Weekly
          title={active.name}
          restricted={g.semantic}
          series={d.series}
          lo={d.lo}
          slot={d.slot}
          seek={d.seek}
        />
      ) : g.semantic && part === 'forecast' ? (
        <Forecast d={d} />
      ) : g.semantic && ['stops', 'home', 'trips', 'motion'].includes(part) ? (
        <GroupStats d={d} topic={part === 'stops' ? 'places' : part} />
      ) : (
        <>
          {!full && (
            <div className="trip-stats group-kpis">
              {[
                [
                  g.semantic ? 'Osoby w grupie' : 'Telefonogodziny',
                  number(size ?? (available.length ? sum : null)),
                ],
                ['Widoczne rejony', number(d.rows.length || null)],
                ['Ruch netto ≥ 100 m', share == null ? '—' : number(share, 1) + '%'],
                ['Dostępne godziny', available.length + ' / ' + d.series.length],
              ].map(([label, value]) => (
                <div key={label}>
                  <span className="subtle">{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
              <Help name="statystyki grupy">
                Ruch to udział przemieszczeń w sklasyfikowanych godzinach obserwacji. Pomijamy brakujące i
                ukryte wyniki. Minimalna liczebność to {workspace.minimum}.
              </Help>
            </div>
          )}
          <MapView d={d} />
        </>
      )}
    </>
  )
}
export function Groups({ d }: Props) {
  const g = d.groups
  const [remove, setRemove] = useState('')
  const [search, find] = useState('')
  if (d.discovery.discovered) return <Discovered d={d} />
  const blank = g.blank
  function edit(root: Block, name = '', id = '', segment = blank.segment) {
    const group = { root, name, id, segment }
    g.setDraft(group)
    d.update({ rule: id ? g.definition(group) : undefined })
    d.setTab('Kreator grup', id)
  }
  const mode = (workspace.discovery || (schema && Object.keys(schema.segments).length > 0)) && (
    <div className="segments" aria-label="Zbiór">
      {workspace.discovery && (
        <button
          aria-pressed={false}
          onClick={() =>
            d.update({ discovery_id: undefined, compare_group: undefined }, '/groups/discovered/list')
          }
        >
          Odkryte
        </button>
      )}
      <button aria-pressed={g.semantic} onClick={() => g.switchMode(true)}>
        Populacja
      </button>
      <button aria-pressed={!g.semantic} onClick={() => g.switchMode(false)}>
        Urządzenia
      </button>
    </div>
  )
  if (d.tab === 'Statystyki' && g.active) return <Stats d={d} />
  if (d.tab !== 'Grupy')
    return (
      <>
        <div className="between flex-wrap">
          <button
            className="jump flex items-center gap-1"
            onClick={() => (d.tab === 'Porównanie' && g.a ? g.open(g.a) : d.setTab('Grupy'))}
          >
            <ArrowLeft size={15} />
            {d.tab === 'Porównanie' && g.a ? 'Statystyki · ' + g.a.name : 'Wszystkie grupy'}
          </button>
          {d.tab === 'Kreator grup' && mode}
        </div>
        {d.tab === 'Kreator grup' ? (
          <Builder d={d} />
        ) : d.tab === 'Porównanie' ? (
          <Comparison d={d} />
        ) : (
          <p role="status">Ta grupa nie jest dostępna w tym wydaniu.</p>
        )}
      </>
    )
  const sections = new Map<string, Group[]>()
  const term = search.trim().toLowerCase()
  for (const item of g.saved) {
    const segment = item.segment && schema?.segments[item.segment]
    const key = segment ? axes[segment.Axis] : 'Obserwacje telefonów'
    if (![key, item.name, describe(item.root)].join(' ').toLowerCase().includes(term)) continue
    if (!sections.has(key)) sections.set(key, [])
    sections.get(key)!.push(item)
  }
  return (
    <>
      <div className="group-toolbar">
        {mode}
        <Input
          aria-label="Szukaj grupy"
          placeholder="Szukaj grupy…"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        {!g.semantic && g.context && (
          <Button variant="outline" onClick={() => edit(g.context!)}>
            Z bieżących filtrów
          </Button>
        )}
        <Button size="sm" onClick={() => edit(blank.root)}>
          <Plus />
          Nowa grupa
        </Button>
      </div>
      {g.failed && <p role="alert">Zapis lokalny niedostępny. Zmiany pozostaną do odświeżenia.</p>}
      {!sections.size && <p className="subtle">Brak grup spełniających kryteria.</p>}
      {[...sections]
        .sort(([a], [b]) => Object.values(axes).indexOf(a) - Object.values(axes).indexOf(b))
        .map(([key, items]) => (
          <section key={key} className="group-category">
            <h2>
              {key}
              <span>{items.length}</span>
            </h2>
            <div className="group-list">
              {items.map((item) => {
                const s = item.segment && schema?.segments[item.segment]
                return (
                  <article className="card" key={item.id}>
                    <button
                      className="open-group"
                      aria-label={'Statystyki · ' + item.name}
                      onClick={() => g.open(item)}
                    >
                      <strong>{item.name}</strong>
                      <span className="subtle">
                        {s
                          ? number(s.Size) +
                            ' osób' +
                            (allVisits(item.root) ? '' : ' w segmencie · ' + describe(item.root))
                          : describe(item.root)}
                      </span>
                      <ChevronRight size={17} />
                    </button>
                    <Popover.Root onOpenChange={() => setRemove('')}>
                      <Popover.Trigger className="group-more" aria-label={'Opcje · ' + item.name}>
                        <Ellipsis size={17} />
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          className="panel shadow-panel group-management"
                          align="end"
                          sideOffset={4}
                          collisionPadding={8}
                          aria-label={'Opcje · ' + item.name}
                        >
                          {remove === item.id ? (
                            <>
                              <Button
                                variant="destructive"
                                size="sm"
                                onClick={() => {
                                  g.persist(g.saved.filter((c) => c !== item))
                                  setRemove('')
                                }}
                              >
                                Usuń grupę
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setRemove('')}>
                                Anuluj
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => edit(item.root, item.name, item.id, item.segment)}
                              >
                                Edytuj
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  edit(item.root, item.name.slice(0, 51) + ' · kopia', '', item.segment)
                                }
                              >
                                <Copy />
                                Kopiuj
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={'Usuń ' + item.name}
                                onClick={() => setRemove(item.id)}
                              >
                                <Trash2 /> Usuń
                              </Button>
                            </>
                          )}
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>
                  </article>
                )
              })}
            </div>
          </section>
        ))}
    </>
  )
}

export function GroupInspector({ d }: Props) {
  const results = d.groups.reports ?? d.groups.results
  const selected =
    d.groups.pair ?? (d.groups.active ? [d.groups.active] : d.tab === 'Kreator grup' ? [d.groups.draft] : [])
  return (
    <section className="section">
      <h3 className="between">
        Definicje grup
        <Help name="wyniki grup">
          Warunki obowiązują w wybranym okresie. SQL pokazuje postać zapytania. Wartości oblicza API dla
          widocznych klas.
        </Help>
      </h3>
      {!selected.length && <p>Wybierz grupę, aby otworzyć jej statystyki.</p>}
      {selected.map((g, i) => (
        <div key={i} className="space-y-2 break-words">
          <h2 style={{ color: colors[i] }}>
            {selected.length === 2 && (i ? 'B · ' : 'A · ')}
            {g.name || 'Nowa grupa'}
          </h2>
          <p>{describe(g.root)}</p>
          {results && (
            <details>
              <summary>SQL · Athena</summary>
              <pre className="text-xs whitespace-pre-wrap">{results[i].SQL}</pre>
            </details>
          )}
        </div>
      ))}
      {d.groups.semantic ? (
        <p className="subtle">
          Każda osoba ma jeden strumień obserwacji. Łączymy zbyt małe klasy przed filtrowaniem. Raport
          obejmuje pełne, stałe tygodnie lokalne w zakresie.
        </p>
      ) : (
        <p className="subtle">
          Pomijamy zbyt małe klasy przed filtrowaniem. Pozostałe rejony to połączone małe rejony symulacji w
          tej samej godzinie i klasie.
        </p>
      )}
    </section>
  )
}
