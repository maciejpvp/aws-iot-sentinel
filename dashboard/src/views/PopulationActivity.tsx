import { Combobox } from '../components/ui/Combobox'
import type { Dashboard } from '../hooks/useDashboard'
import { date, hours, hour, number, workspace } from '../lib/release'
import { allVisits, matchReports, measure, metrics, total, type Report, type Metric } from '../lib/activity'
import { Card } from './ActivityView'

type Props = { d: Dashboard }
const palette = ['var(--mobility)', 'var(--geo)']
const clock = (minutes: number) =>
  String(Math.floor(Math.round(minutes) / 60)).padStart(2, '0') +
  ':' +
  String(Math.round(minutes) % 60).padStart(2, '0')
function display(metric: Metric, value: number | null) {
  if (value == null) return '—'
  return metric === 'morning' ? clock(value) : number(value, 1)
}
export function Measure({ d }: Props) {
  return (
    <label className="flex-1 min-w-44">
      <b>Miara</b>
      {!d.groups.unfiltered && (
        <span className="block subtle">Poranki i parki wymagają wszystkich wizyt.</span>
      )}
      <Combobox
        aria-label="Miara"
        className="field"
        value={d.groups.metric}
        onValueChange={(next) => d.groups.setMetric(next as Metric)}
        options={Object.entries(metrics).map(([value, [name]]) => {
          const disabled = (value === 'morning' || value === 'parks') && !d.groups.unfiltered
          return { value, disabled, label: name + (disabled ? ' · wymaga wszystkich wizyt' : '') }
        })}
      />
    </label>
  )
}

function Heatmap({ report, index }: { report: Report; index: number }) {
  const periods = [...workspace.activity!.fields.day_period, '']
  const days = [...workspace.activity!.fields.day_type, '']
  return (
    <Card
      help="Odsetek widocznych wizyt w danym typie dnia i porze dla wspólnych tygodni i kategorii. Pominięta klasa nie oznacza zera."
      title={(index ? 'B' : 'A') + ' · Rozkład wizyt'}
    >
      <div
        className="grid gap-1 text-center text-xs items-center"
        style={{ gridTemplateColumns: 'minmax(54px,auto) repeat(5,minmax(0,1fr))' }}
      >
        <span />
        {periods.map((p) => (
          <span key={p}>{p || 'Inne*'}</span>
        ))}
        {days.map((day) => (
          <div key={day} className="contents">
            <span>{day || 'Inne*'}</span>
            {periods.map((period) => {
              const cells = report.Cells.filter((c) => c.DayType === day && c.Period === period)
              const value = measure(report, 'rhythm', cells)
              return (
                <div
                  key={period}
                  className="rounded py-3 bg-muted"
                  title={value == null ? 'Brak widocznej klasy' : total(cells) + ' wizyt'}
                  style={{
                    background:
                      value == null
                        ? undefined
                        : 'color-mix(in srgb,' +
                          palette[index] +
                          ' ' +
                          Math.min(50, 10 + value) +
                          '%,var(--color-card))',
                  }}
                >
                  {value == null ? '—' : number(value, 0) + '%'}
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <p className="subtle mt-3">
        * Połączone przedziały. Każde pole pokazuje udział we wszystkich widocznych wizytach grupy.
      </p>
    </Card>
  )
}

export function ActivitySummary({ d }: Props) {
  const { reports, metric } = d.groups
  if (!reports) return null
  const rows = matchReports(reports, metric)
  const [title, unit] = metrics[metric]
  const categories = Array.from(new Set(rows[0].Cells.map((c) => c.Category))).sort()
  if (!categories.length)
    return (
      <p className="subtle py-4">
        Brak {rows.length === 2 ? 'wspólnych ' : ''}pełnych tygodni z widocznymi wynikami dla tej miary.
        Wybierz dłuższy okres lub szersze warunki.
      </p>
    )
  const weeks = new Set(rows[0].Cells.map((c) => c.Start))
  const eligible = workspace.activity!.weeks.filter(
    ([a, b]) => a >= hours[d.lo] && b <= hours[d.hi] + hour,
  ).length
  const values = rows.map((r) => measure(r, metric)!)
  const delta = values[0] - values[1]
  const split = metric === 'rhythm' ? 'Period' : metric === 'days' ? 'DayType' : 'Category'
  const labels =
    split === 'Period'
      ? [...workspace.activity!.fields.day_period, '']
      : split === 'DayType'
        ? workspace.activity!.fields.day_type
        : categories
  const bars = labels.map((label) =>
    rows.map((r) =>
      measure(
        r,
        metric,
        r.Cells.filter((c) => c[split] === label),
      ),
    ),
  )
  const max =
    metric === 'popularity' || metric === 'rhythm'
      ? 100
      : metric === 'morning'
        ? 720
        : Math.max(1, ...bars.flat().map((n) => n ?? 0))
  const peak = (index: number) =>
    labels
      .map((label, j) => ({ label: label || 'Połączone pory', value: bars[j][index] }))
      .filter((x) => x.value != null)
      .sort((a, b) => b.value! - a.value!)[0]
  const distribution = metric === 'popularity' || metric === 'rhythm'
  return (
    <div className="stack">
      <Card
        title={title}
        help={
          unit +
          ' · uwzględniamy pełne tygodnie w okresie i tylko wspólne widoczne kategorie. Min.–maks. pokazuje rozrzut tygodniowy. Kreska oznacza brak lub ukryty wynik.'
        }
        action={
          <span>
            {weeks.size}/{eligible} tyg. · {unit}
          </span>
        }
      >
        <div className="flex flex-wrap gap-5 justify-between">
          {rows.map((r, i) => {
            const sample = metric === 'morning' ? total(r.Cells, 'MorningCount') : total(r.Cells)
            const top = peak(i)
            const points = [...weeks].map((start) =>
              measure(
                r,
                metric,
                r.Cells.filter((c) => c.Start === start),
              )!,
            )
            return (
              <div key={i}>
                <h3 style={{ color: palette[i] }}>
                  {rows.length === 2 ? (i ? 'B' : 'A') + ' · ' : ''}
                  {r.Size} osób w grupie
                </h3>
                <strong className="text-2xl">
                  {distribution ? (top?.label ?? '—') : display(metric, values[i])}
                </strong>
                {distribution && top && <b> · {number(top.value, 1)}%</b>}
                <p className="subtle">
                  {number(sample)} {metric === 'morning' ? 'poranków z wizytą' : 'wizyt'}
                </p>
                {!distribution && points.length > 1 && (
                  <p className="subtle">
                    Min.–maks. tygodniowe · {display(metric, Math.min(...points))} –{' '}
                    {display(metric, Math.max(...points))}
                  </p>
                )}
              </div>
            )
          })}
          {rows.length === 2 && !distribution && (
            <div>
              <h3>Różnica A − B</h3>
              <strong className="text-2xl">
                {delta > 0 ? '+' : ''}
                {number(delta, 1)}
              </strong>
              <p className="subtle">{metric === 'morning' ? 'min' : unit}</p>
            </div>
          )}
        </div>
        <div className="mt-4 space-y-3">
          {labels.map((label, j) => (
            <div key={label}>
              <div className="between mb-1">
                <b>
                  {label || 'Połączone pory'}{' '}
                  {weeks.size > 1 && split === 'Category' && (
                    <small className="subtle">
                      · {new Set(rows[0].Cells.filter((c) => c.Category === label).map((c) => c.Start)).size}{' '}
                      tyg.
                    </small>
                  )}
                </b>
                {distribution && bars[j].length === 2 && bars[j].every((v) => v != null) && (
                  <span className="subtle">A − B · {number(bars[j][0]! - bars[j][1]!, 1)} p.p.</span>
                )}
              </div>
              {bars[j].map((value, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span style={{ color: palette[i] }}>{i ? 'B' : 'A'}</span>
                  <div className="flex-1 bg-muted rounded h-2.5">
                    {value != null && (
                      <div
                        className="h-full rounded"
                        style={{ background: palette[i], width: (value / max) * 100 + '%' }}
                      />
                    )}
                  </div>
                  <b className="w-14 text-right">
                    {display(metric, value)}
                    {distribution && value != null && '%'}
                  </b>
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="subtle mt-4">
          {metric === 'morning'
            ? 'Średnia godzina pierwszej wizyty między 06:00 a 12:00 w danym dniu, tylko dla widocznych poranków. Nie określa pobudki.'
            : metric === 'days'
              ? 'Średnia dzienna z pięciu dni pon.–pt. i dwóch dni weekendu. Uwzględniamy tylko tygodnie i kategorie z widocznymi wynikami dla obu typów dni.'
              : metric === 'frequency' || metric === 'parks'
                ? 'Na 100 osób z rejestru w tygodniu. Różnice w dostępności danych mogą wpływać na wynik.'
                : metric === 'duration'
                  ? 'Każda zakończona wizyta ma równą wagę.'
                  : 'Udziały w widocznej części próby.'}{' '}
          {rows.length === 2 &&
            metric !== 'morning' &&
            'Porównujemy tylko kategorie widoczne w obu grupach w danym tygodniu.'}{' '}
          Kreska oznacza brak danych lub ukryty wynik.
        </p>
      </Card>
      {metric !== 'morning' && rows.length === 2 && (
        <div className="duo">
          {rows.map((r, i) => (
            <Heatmap key={i} report={r} index={i} />
          ))}
        </div>
      )}
    </div>
  )
}

export function ActivityTimeline({ d }: Props) {
  const weeks = (workspace.activity!.weeks ?? []).filter(
    ([start, end]) => start >= hours[d.lo] && end <= hours[d.hi] + hour,
  )
  const reports = d.groups.reports ? matchReports(d.groups.reports, d.groups.metric) : []
  const metric = d.groups.metric
  const values = weeks.map(([start]) =>
    reports.map((r) => {
      const cells = r.Cells.filter((c) => c.Start === start)
      return measure(r, metric === 'popularity' || metric === 'rhythm' ? 'frequency' : metric, cells)
    }),
  )
  const max = Math.max(1, ...values.flat().map((v) => v ?? 0))
  return (
    <div className="px-4 pb-2 flex-1 min-h-0 flex flex-col">
      <div className="between text-xs gap-2">
        <span>
          {d.tab === 'Grupy'
            ? 'Pełne tygodnie raportowe'
            : metric === 'morning'
              ? 'Pierwsza poranna wizyta'
              : metric === 'duration'
                ? 'Minuty na wizytę'
                : metric === 'days'
                  ? 'Wizyty / 100 osób / dzień'
                  : 'Wizyty / 100 osób / tydz.'}
        </span>
        <button className="jump" onClick={() => d.focus(d.filter, undefined, [0, hours.length - 1])}>
          Całe wydanie
        </button>
      </div>
      <div className="flex gap-1 flex-1 min-h-0 overflow-x-auto">
        {weeks.map(([start, end], i) => {
          const title =
            date(start) +
            ' – ' +
            date(end - 1) +
            ' · ' +
            values[i].map((n, j) => (j ? 'B' : 'A') + ' ' + display(metric, n)).join(' · ')
          return (
            <button
              key={start}
              title={title}
              aria-label={title}
              aria-pressed={hours[d.lo] === start && hours[d.hi] + hour === end}
              className="flex flex-1 items-end justify-center gap-1 min-w-14 bg-muted rounded aria-pressed:outline aria-pressed:outline-primary -outline-offset-1 relative"
              onClick={() => d.focus(d.filter, undefined, [hours.indexOf(start), hours.indexOf(end - hour)])}
            >
              {values[i].map((v, j) =>
                v == null ? (
                  <span key={j}>—</span>
                ) : (
                  <span
                    key={j}
                    className="w-1/3 max-w-24 rounded-t"
                    style={{ height: (100 * v) / max + '%', background: palette[j] }}
                  />
                ),
              )}
              <span className="absolute top-1 bg-card rounded text-xs px-1 whitespace-nowrap">
                {date(start).slice(0, -5)}
                {weeks.length < 4 && ' – ' + date(end - 1).slice(0, -5)}
              </span>
            </button>
          )
        })}
        {!weeks.length && <p className="subtle">Wybierz pełny tydzień raportowy.</p>}
      </div>
    </div>
  )
}

export function Questions({ d }: Props) {
  const g = d.groups
  const options: [string, Metric, string][] = [
    ['age', 'parks', 'Która grupa wieku częściej odwiedza okolice parków?'],
    ['age', 'morning', 'Kiedy zaczynają się poranne wizyty?'],
    ['age', 'days', 'Jak różnią się dni robocze i weekendy?'],
    ['occupation', 'rhythm', 'Jak wygląda dzień różnych grup zawodowych?'],
    ['nationality', 'popularity', 'Przy jakich miejscach najczęściej notujemy wizyty?'],
  ]
  return (
    <details className="questions" key={d.tab}>
      <summary>Pytania o populację</summary>
      {options.map(([axis, metric, label]) => {
        const choices = g.saved
          .filter(
            (group) =>
              group.segment &&
              workspace.activity!.segments[group.segment].Axis === axis &&
              allVisits(group.root),
          )
          .sort(
            (a, b) =>
              workspace.activity!.segments[b.segment!].Size - workspace.activity!.segments[a.segment!].Size,
          )
        const a = choices[0],
          b = choices.find((c) => c.segment !== a.segment)
        if (!a || !b) return null
        return (
          <button
            key={metric}
            className="text-left text-sm hover:text-primary"
            onClick={() => {
              g.setIDs([a.id, b.id])
              g.setMetric(metric)
              d.setTab('Porównanie')
              d.setExpanded(false)
              if (innerWidth < 960) d.setLeft(false)
            }}
          >
            {label}
          </button>
        )
      })}
      <p className="subtle">
        Porównanie korzysta z zakresu czasu i definicji grup. Filtry urządzeń nie mają tu zastosowania.
      </p>
    </details>
  )
}
