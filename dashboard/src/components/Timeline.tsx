import { Combobox } from '../components/ui/Combobox'
import { ActivityTimeline } from '../views/PopulationActivity'
import { memo, useMemo, useState, useCallback, useRef } from 'react'
import { Dialog, DialogContent, DialogTrigger } from './ui/dialog'
import { availability, timeAt, timelineValues, windowFor, type Range } from '../lib/windows'
import { Rhythm } from '../views/Explore'
import { Movement } from '../views/ActivityView'
import { ChevronDown, ChevronUp, Play, Pause, CalendarDays, ChartNoAxesCombined } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import {
  boundary,
  workspace,
  date,
  iso,
  dates,
  days,
  dayStart,
  hour,
  hours,
  period,
  time,
  number,
} from '../lib/release'
import { Help } from './Help'
import { Button } from './ui/button'

export function RangePicker({ d }: { d: Dashboard }) {
  const [open, setOpen] = useState(false)
  const [[lo, hi], setRange] = useState<Range>([d.lo, d.hi])
  const partial = dates[d.lo - 1] === dates[d.lo] || dates[d.hi + 1] === dates[d.hi]
  return (
    <Dialog
      open={open}
      onOpenChange={(show) => {
        if (show) setRange([d.lo, d.hi])
        setOpen(show)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="range">
          <CalendarDays />
          {date(hours[d.lo])}
          {partial && ' ' + boundary(hours[d.lo])}
          {dates[d.lo] !== dates[d.hi] && ' – ' + date(hours[d.hi])}
          {partial && ' – ' + boundary(hours[d.hi] + hour)}
          <ChevronDown />
        </Button>
      </DialogTrigger>
      <DialogContent title={'Zakres analizy · ' + workspace.timezone}>
        <div className="grid grid-cols-2 gap-3">
          <span>Od</span>
          <span>Do</span>
          {([lo, hi] as const).map((idx, k) => (
            <input
              key={k}
              className="field"
              type="date"
              aria-label={k ? 'Do dnia' : 'Od dnia'}
              min={days[0]}
              max={days.at(-1)}
              value={iso(hours[idx])}
              onChange={(e) => {
                const a = dayStart(e.target.value)
                if (a < 0) return
                const b = hours.findLastIndex((t) => iso(t) === e.target.value)
                setRange(k ? [Math.min(lo, b), b] : [a, Math.max(hi, a)])
              }}
            />
          ))}
          {([lo, hi] as const).map((idx, k) => (
            <Combobox
              key={k}
              aria-label={k ? 'Koniec przedziału' : 'Początek przedziału'}
              className="field"
              value={idx}
              onValueChange={(next) => setRange(k ? [lo, +next] : [+next, hi])}
              options={hours.flatMap((t, i) =>
                dates[i] === dates[idx]
                  ? [
                      {
                        value: i,
                        disabled: k ? i < lo : i > hi,
                        label: boundary(t + k * hour) + (k && iso(t + hour) !== dates[i] ? ' (+1)' : ''),
                      },
                    ]
                  : [],
              )}
            />
          ))}
        </div>
        <div className="between">
          <Button variant="outline" onClick={() => setRange([0, hours.length - 1])}>
            Całe wydanie
          </Button>
          <Button
            onClick={() => {
              setOpen(false)
              d.focus(d.filter, undefined, [lo, hi])
            }}
          >
            Zastosuj
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
const Chart = memo(function Chart(
  d: Pick<
    Dashboard,
    'series' | 'view' | 'comparison' | 'lo' | 'hi' | 'now' | 'seek' | 'restricted' | 'expanded' | 'playing'
  > & {
    preview: (t?: number) => void
    dragging: boolean
  },
) {
  const [hover, setHover] = useState<number>()
  const rows = d.series
  const detail = d.view === 'forecast'
  const relative = !!d.comparison && !detail
  const step = 1000 / rows.length
  const x = (i: number) => (i + 0.5) * step
  const { graphic, peak, actual, forecast, pinned, ref, empty } = useMemo(() => {
    const slots = hours.slice(d.lo, d.hi + 1)
    const ref = relative ? d.comparison : undefined
    const actual = timelineValues(rows, slots, relative)
    const pinned = ref ? timelineValues(ref, slots, true) : []
    const forecast = relative ? [] : rows.map((r, i) => (actual[i] == null ? null : r.Forecast))
    const max = Math.max(
      1,
      ...rows.map((r, i) =>
        actual[i] == null
          ? 0
          : Math.max(
              actual[i],
              forecast[i] ?? 0,
              detail ? (r.High ?? 0) : 0,
              detail ? (r.PreviousMoving ?? 0) : 0,
            ),
      ),
    )
    const peak = relative ? 100 : max <= 4 ? Math.ceil(max) : Math.ceil(max / 4) * 4
    const y = (n: number) => 96 - (91 * n) / peak
    const graphic = (
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
        {rows.map((r, i) =>
          actual[i] == null ? (
            <rect key={i} x={i * step} width={step} y="0" height="100" fill="currentColor" opacity=".065" />
          ) : (
            detail && (
              <g key={i}>
                {r.PreviousMoving != null && (
                  <rect
                    x={x(i) - step * 0.3}
                    width={step * 0.6}
                    y={y(r.PreviousMoving)}
                    height={96 - y(r.PreviousMoving)}
                    fill="var(--color-muted-foreground)"
                    opacity=".34"
                  />
                )}
                {r.Low != null && r.High != null && (
                  <rect
                    x={i * step}
                    width={step}
                    y={y(r.High)}
                    height={Math.max(1, y(r.Low) - y(r.High))}
                    fill="var(--deviation)"
                    opacity=".3"
                  />
                )}
              </g>
            )
          ),
        )}
        {[actual, forecast, pinned].map((values, k) => {
          const color = ['var(--mobility)', 'var(--color-primary)', 'var(--geo)'][k]
          const line = values
            .map((v, i) => (v == null ? '' : (values[i - 1] == null ? 'M' : 'L') + x(i) + ',' + y(v)))
            .join(' ')
          return (
            <g key={k}>
              <path
                d={line}
                fill="none"
                stroke={color}
                vectorEffect="non-scaling-stroke"
                strokeWidth={k ? 1.65 : 2}
                strokeDasharray={[undefined, '6 4', '2 3'][k]}
                strokeLinejoin="round"
              />
              {values.map(
                (v, i) =>
                  v != null &&
                  values[i - 1] == null &&
                  values[i + 1] == null && (
                    <path
                      key={i}
                      d={'M' + x(i) + ',' + y(v) + 'h0.01'}
                      strokeLinecap="round"
                      strokeWidth="5"
                      vectorEffect="non-scaling-stroke"
                      stroke={color}
                    />
                  ),
              )}
            </g>
          )
        })}
      </svg>
    )
    return { graphic, peak, actual, forecast, pinned, ref, empty: actual.every((v) => v == null) }
  }, [rows, d.lo, d.hi, d.comparison, detail, relative])
  const first = hours[d.lo]
  const end = hours[d.hi] + hour
  const position = (t: number) => ((t - first) / (end - first)) * 100 + '%'
  const grip = useRef(0)
  const pointerTime = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return timeAt((e.clientX - grip.current - rect.left) / rect.width, first, end)
  }
  const axes = useMemo(() => {
    const ticks = Math.min(4, peak)
    const daily = rows.length > 48
    const marks = daily
      ? hours.slice(d.lo, d.hi + 1).filter((_, i) => !i || dates[d.lo + i] !== dates[d.lo + i - 1])
      : Array.from({ length: rows.length + 1 }, (_, i) => first + i * hour)
    const stride = Math.max(1, Math.ceil((marks.length - 1) / 8))
    return (
      <>
        {d.expanded &&
          Array.from({ length: ticks + 1 }, (_, i) => (
            <span key={i} style={{ top: 96 - (91 * i) / ticks + '%' }}>
              {(peak * i) / ticks}
              {relative && '%'}
            </span>
          ))}
        {marks.map(
          (t, i) =>
            i % stride === 0 && (
              <div
                className="time-tick"
                key={t}
                style={{ left: position(t) }}
                data-minor={i % (stride * 2) !== 0}
              >
                <span style={{ transform: 'translateX(-' + position(t) + ')' }}>
                  {daily
                    ? date(t).slice(0, -5)
                    : rows.length > 25 && time(t) === '00:00'
                      ? date(t).slice(0, -5)
                      : boundary(t)}
                </span>
              </div>
            ),
        )}
      </>
    )
  }, [d.lo, d.hi, d.expanded, peak, relative, rows.length])
  const [keyboard, setKeyboard] = useState(false)
  const tip = d.dragging ? d.now : (hover ?? (keyboard ? d.now : undefined))
  const index = Math.floor(((tip ?? d.now) - first) / hour)
  const value = rows[index]
  const display = (v: number | null, r: typeof value) =>
    v == null ? availability(r, hours[index + d.lo], d.restricted) : number(v, 1) + (relative ? '%' : '')
  return (
    <div
      className={'plot' + (d.expanded ? '' : ' mini')}
      role="slider"
      tabIndex={0}
      aria-label="Czas na wykresie"
      aria-valuemin={first}
      aria-valuemax={end - 1}
      aria-valuenow={Math.floor(d.now)}
      aria-valuetext={
        date(d.now) +
        ' ' +
        time(d.now, true) +
        ' · ' +
        display(actual[Math.floor((d.now - first) / hour)], rows[Math.floor((d.now - first) / hour)])
      }
      onBlur={() => setKeyboard(false)}
      onFocus={(e) => setKeyboard(e.currentTarget.matches(':focus-visible'))}
      onPointerDown={(e) => {
        setKeyboard(false)
        if (!e.isPrimary || e.button !== 0) return
        e.currentTarget.focus({ preventScroll: true })
        const handle = (e.target as Element).closest('.playhead')
        grip.current = handle ? e.clientX - handle.getBoundingClientRect().left - 1 : 0
        e.currentTarget.setPointerCapture(e.pointerId)
        setHover(undefined)
        d.preview(pointerTime(e))
      }}
      onPointerMove={(e) => {
        if (!e.isPrimary) return
        if (e.currentTarget.hasPointerCapture(e.pointerId)) d.preview(pointerTime(e))
        else if (e.pointerType !== 'touch') setHover(pointerTime(e))
      }}
      onPointerLeave={() => setHover(undefined)}
      onLostPointerCapture={() => {
        grip.current = 0
        d.preview()
      }}
      onPointerUp={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        d.seek(pointerTime(e), true)
        d.preview()
      }}
      onKeyDown={(e) => {
        setKeyboard(true)
        const step = e.shiftKey ? hour : 1000
        const targets: Record<string, number> = {
          Home: first,
          End: end - 1,
          PageUp: d.now + hour,
          PageDown: d.now - hour,
          ArrowLeft: d.now - step,
          ArrowRight: d.now + step,
          ArrowDown: d.now - step,
          ArrowUp: d.now + step,
        }
        if (!Object.hasOwn(targets, e.key)) return
        e.preventDefault()
        setHover(undefined)
        d.seek(targets[e.key], true)
      }}
    >
      {axes}
      {graphic}
      {empty && (
        <div className="absolute inset-0 grid place-items-center text-xs">
          {d.restricted ? 'Bieżąca grupa · brak klasyfikacji lub wynik ukryty' : 'Brak klasyfikacji'}
        </div>
      )}
      <div className="playhead" data-playing={d.playing && !d.dragging} style={{ left: position(d.now) }} />
      {tip != null && value && (
        <>
          {!d.dragging && <div className="time-guide" style={{ left: position(tip) }} />}
          <div
            className="time-tip panel shadow-panel"
            style={{ left: position(tip), transform: 'translateX(-' + position(tip) + ')' }}
          >
            <strong>
              {date(tip)} · {time(tip, true)}
            </strong>
            <div className="subtle">{period(index + d.lo)} · ≥100 m netto</div>
            <div>
              {ref ? 'Grupa A' : 'Obserwacje'} · {display(actual[index], value)}
            </div>
            {ref ? (
              <div>Grupa B · {display(pinned[index], ref[index])}</div>
            ) : (
              <div>Prognoza · {number(forecast[index], 1)}</div>
            )}
            {detail && actual[index] != null && (
              <div>
                Wczoraj · {number(value.PreviousMoving)} · P10–P90 · {number(value.Low)}–{number(value.High)}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
})
export function Timeline({ d }: { d: Dashboard }) {
  const [draft, setDraft] = useState<number>()
  const { setScrubbing } = d
  const preview = useCallback(
    (t?: number) => {
      setDraft(t)
      setScrubbing(t != null)
    },
    [setScrubbing],
  )
  const now = d.scrubbing ? (draft ?? d.now) : d.now
  const mode = ['bars', 'donut'].find((m) => m === d.query.get('chart')) ?? 'line'
  const activity = d.weekly
  const relative = !!d.groups.pair
  const chart = relative || d.view === 'forecast' || (d.restricted && mode === 'donut') ? 'line' : mode
  const detail = useMemo(
    () =>
      d.expanded &&
      chart !== 'line' && (
        <div className="dock-detail min-h-0 flex-1 overflow-auto">
          {chart === 'bars' ? <Rhythm d={d} /> : <Movement d={d} />}
        </div>
      ),
    [chart, d],
  )
  const presets = useMemo(() => {
    if (!activity) return [1, 7, 30].map((n) => windowFor(dates, d.slot, n))
    const weeks = workspace.activity!.weeks
    if (!weeks?.length) return []
    const index = Math.max(
      0,
      weeks.findIndex(([a, b]) => hours[d.slot] >= a && hours[d.slot] < b),
    )
    return [1, 4].map(
      (n) =>
        [
          hours.indexOf(weeks[Math.max(0, index - n + 1)][0]),
          hours.indexOf(weeks[Math.min(weeks.length - 1, Math.max(index, n - 1))][1] - hour),
        ] as Range,
    )
  }, [d.slot, activity])
  const fullDays = useMemo(
    () =>
      dates[d.lo - 1] === dates[d.lo] || dates[d.hi + 1] === dates[d.hi]
        ? 0
        : new Set(dates.slice(d.lo, d.hi + 1)).size,
    [d.lo, d.hi],
  )
  const series = relative && d.groups.results ? d.groups.results[0].Series : d.series
  const hasGap = useMemo(() => series.some((r) => !r.Classified), [series])
  return (
    <footer data-weekly={activity} className="flex h-full flex-col border-t bg-card">
      <div className="time-tools">
        {activity ? (
          <strong>Raport tygodniowy</strong>
        ) : (
          <>
            <Button size="icon-sm" aria-label={d.playing ? 'Wstrzymaj' : 'Odtwórz'} onClick={d.play}>
              {d.playing ? <Pause /> : <Play />}
            </Button>
            <Combobox
              aria-label="Tempo"
              className="bg-card"
              value={d.speed}
              onValueChange={(next) => d.setSpeed(Number(next))}
              options={[1, 10, 60, 300, 1800, 7200].map((value) => ({ value, label: value + '×' }))}
            />
            <div>
              <span className="subtle hidden xl:inline">Chwila</span>
              <b>{time(now, true)}</b>
              <p className="subtle text-[10px]">{date(now)}</p>
            </div>
          </>
        )}
        {!activity && !d.expanded && (
          <div className="compact-key">
            <span>
              <i style={{ background: 'var(--mobility)' }} /> ≥100 m netto ·{' '}
              {relative ? 'A · % sklasyfikowanych' : d.restricted && !d.deviceGroup ? 'osoby' : 'telefony'}
            </span>
            <span className="truncate">
              {relative ? (
                <>
                  <i className="comparison-key" /> B · {d.groups.b?.name}
                </>
              ) : (
                <>
                  <i className="forecast-key" /> Prognoza
                  {d.view === 'forecast' && (
                    <>
                      {' '}
                      · <i style={{ background: 'var(--deviation)' }} /> P10–P90 · ▥ Wczoraj
                    </>
                  )}
                </>
              )}
            </span>
          </div>
        )}
        <div className="segments ml-auto">
          {presets.map((range, i) => {
            return (
              <button
                key={i}
                aria-pressed={fullDays === (activity ? [7, 28] : [1, 7, 30])[i]}
                onClick={() => d.focus(d.filter, undefined, range)}
              >
                {(activity ? ['Tydzień', '4 tyg.'] : ['Dzień', 'Tydzień', '30 dni'])[i]}
              </button>
            )
          })}
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-expanded={d.expanded}
          aria-label="Wykres czasu"
          onClick={() => d.setExpanded(!d.expanded)}
        >
          {d.expanded ? <ChevronDown /> : <ChevronUp />}
        </Button>
        {activity ? (
          <Help name="pełne tygodnie">
            Stałe lokalne tygodnie liczymy wstecz od końca wydania. Kliknięcie ograniczy zakres do całego
            tygodnia. Obie grupy mają tę samą skalę.
          </Help>
        ) : (
          <Help name="oś czasu">
            {relative
              ? 'Odsetek sklasyfikowanych telefonogodzin z ruchem ≥100 m we wspólnych godzinach A i B.'
              : 'Linia ciągła pokazuje liczbę ' +
                (d.restricted && !d.deviceGroup ? 'osób' : 'telefonów') +
                ' z przemieszczeniem ≥100 m w godzinie. Przerywana to średnia z tej godziny z poprzednich 28 dni. Luki oznaczają brak klasyfikacji lub wyniku.'}{' '}
            Strzałki zmieniają chwilę o sekundę, z Shift o godzinę. Home i End przechodzą do granic zakresu.
          </Help>
        )}
      </div>
      {activity ? (
        <ActivityTimeline d={d} />
      ) : (
        <>
          {d.expanded && (
            <div className="dockhead">
              <div className="flex items-center gap-2 font-semibold text-sm text-foreground">
                <ChartNoAxesCombined size={17} className="text-primary" />
                <Combobox
                  className="bg-card"
                  aria-label="Wykres"
                  disabled={relative || d.view === 'forecast'}
                  value={chart}
                  onValueChange={(next) => d.update({ chart: next })}
                  options={[
                    { value: 'line', label: 'Przemieszczenie ≥100 m netto' },
                    { value: 'bars', label: 'Aktywność' },
                    ...(!d.restricted ? [{ value: 'donut', label: 'Przemieszczenia' }] : []),
                  ]}
                />
              </div>
              {chart === 'line' && (
                <>
                  <span>
                    <i style={{ background: 'var(--mobility)' }} />{' '}
                    {relative
                      ? 'A · % sklasyfikowanych'
                      : d.restricted && !d.deviceGroup
                        ? 'Osoby'
                        : 'Telefony'}
                  </span>
                  {!relative && (
                    <span>
                      <i className="forecast-key" /> Prognoza
                    </span>
                  )}
                  {relative && (
                    <span style={{ color: 'var(--geo)' }}>
                      <i className="comparison-key" /> B · {d.groups.b?.name}
                    </span>
                  )}
                  {d.view === 'forecast' && (
                    <span>
                      <i style={{ background: 'var(--deviation)' }} /> Historia P10–P90 ·
                      <i className="bg-muted-foreground" /> Wczoraj
                    </span>
                  )}
                </>
              )}
              {chart === 'line' && hasGap && <span>▧ Luka w bieżącej serii</span>}
            </div>
          )}
          {detail}
          {relative && !d.comparison ? (
            <p className="subtle m-auto">Brak serii porównawczych</p>
          ) : (
            <Chart
              series={series}
              view={d.view}
              key={d.lo + '-' + d.hi}
              expanded={d.expanded && chart === 'line'}
              restricted={relative || d.restricted}
              comparison={d.comparison}
              lo={d.lo}
              hi={d.hi}
              now={now}
              preview={preview}
              playing={d.playing}
              dragging={d.scrubbing}
              seek={d.seek}
            />
          )}
        </>
      )}
    </footer>
  )
}
