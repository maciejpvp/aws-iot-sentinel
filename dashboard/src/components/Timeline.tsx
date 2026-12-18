import { useState } from 'react'
import { Dialog, DialogContent, DialogTrigger } from './ui/dialog'
import { windowFor, type Range } from '../lib/windows'
import { Rhythm } from '../views/Explore'
import { Movement } from '../views/ActivityView'
import { label } from './Relations'
import { ChevronDown, ChevronUp, Play, Pause, CalendarDays, ChartNoAxesCombined } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import { date, iso, dates, days, dayStart, hour, hours, period, time, number } from '../lib/release'
import { Button } from './ui/button'

export function RangePicker({ d }: { d: Dashboard }) {
  const [open, setOpen] = useState(false)
  const [[lo, hi], setRange] = useState<Range>([d.lo, d.hi])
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
          {dates[d.lo] !== dates[d.hi] && ' – ' + date(hours[d.hi])}
          <ChevronDown />
        </Button>
      </DialogTrigger>
      <DialogContent title="Zakres analizy · Nowy Jork">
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
            <select
              key={k}
              aria-label={k ? 'Koniec przedziału' : 'Początek przedziału'}
              className="field"
              value={idx}
              onChange={(e) => setRange(k ? [lo, +e.target.value] : [+e.target.value, hi])}
            >
              {hours.map((t, i) =>
                dates[i] === dates[idx] ? (
                  <option key={i} value={i} disabled={k ? i < lo : i > hi}>
                    {time(t + k * hour)}
                  </option>
                ) : null,
              )}
            </select>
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
function Chart({ d }: { d: Dashboard }) {
  const [hover, setHover] = useState<number>()
  const rows = d.series
  const ref = d.comparison?.data.Series.slice(d.lo, d.hi + 1)
  const detail = d.view === 'forecast'
  const relative = !!ref && !detail
  const scale = (v: (typeof rows)[number]) =>
    v.Total < 0 ? null : relative ? (v.Total ? (100 * v.Moving) / v.Total : null) : v.Moving
  const tickEvery = Math.ceil(rows.length / (innerWidth < 700 ? 4 : 9))
  const dayTicks = [...new Set(dates.slice(d.lo, d.hi + 1))]
  const dayStep = Math.ceil(dayTicks.length / (innerWidth < 700 ? 4 : 9))
  const max = Math.max(
    1,
    ...rows.flatMap((v, i) => [
      v.Moving,
      v.Forecast ?? 0,
      ref?.[i].Moving ?? 0,
      detail ? (v.High ?? 0) : 0,
      detail ? (v.PreviousMoving ?? 0) : 0,
    ]),
  )
  const peak = relative ? 100 : max <= 4 ? Math.ceil(max) : Math.ceil(max / 4) * 4
  const step = 1000 / rows.length
  const x = (i: number) => (i + 0.5) * step
  const y = (n: number) => 98 - (94 * n) / peak
  const index = hover != null && rows[hover] ? hover : d.slot - d.lo
  const value = rows[index]
  const series = [
    { color: 'var(--color-primary)', values: rows.map(scale) },
    { color: '#44cbb0', values: relative ? [] : rows.map((r) => r.Forecast) },
    { color: '#b292ff', values: ref?.map(scale) ?? [] },
  ]
  const ticks = Math.min(4, peak)
  return (
    <div className="plot">
      {Array.from({ length: ticks + 1 }, (_, i) => (
        <span key={i} style={{ top: y((peak * i) / ticks) + '%' }}>
          {(peak * i) / ticks}
          {relative ? '%' : ''}
        </span>
      ))}
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id="area" x2="0" y2="1">
            <stop stopColor="var(--color-primary)" stopOpacity=".4" />
            <stop offset="1" stopColor="var(--color-primary)" stopOpacity=".03" />
          </linearGradient>
        </defs>
        {detail &&
          rows.map((r, i) => (
            <g key={i}>
              {r.PreviousMoving != null && (
                <rect
                  x={x(i) - step * 0.3}
                  width={step * 0.6}
                  y={y(r.PreviousMoving)}
                  height={98 - y(r.PreviousMoving)}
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
                  fill="#efb765"
                  opacity=".25"
                />
              )}
            </g>
          ))}
        {series.map(({ color, values }, k) => {
          const line = values
            .map((v, i) => (v == null ? '' : (values[i - 1] == null ? 'M' : 'L') + x(i) + ',' + y(v)))
            .join(' ')
          return (
            <g key={k}>
              {k === 0 && (
                <path
                  d={values
                    .map((v, i) =>
                      v == null
                        ? ''
                        : (values[i - 1] == null ? 'M' + x(i) + ',98' : '') +
                          'L' +
                          x(i) +
                          ',' +
                          y(v) +
                          (values[i + 1] == null ? 'L' + x(i) + ',98Z' : ''),
                    )
                    .join(' ')}
                  fill="url(#area)"
                />
              )}
              <path
                d={line}
                fill="none"
                stroke={color}
                vectorEffect="non-scaling-stroke"
                strokeWidth={k ? 1.6 : 2}
                strokeDasharray={k === 1 ? '5 4' : undefined}
                strokeLinejoin="round"
              />
              {values.map(
                (v, i) =>
                  v != null &&
                  values[i - 1] == null &&
                  values[i + 1] == null && <ellipse key={i} cx={x(i)} cy={y(v)} rx="3" ry="3" fill={color} />,
              )}
            </g>
          )
        })}
      </svg>
      <div className="cursor" style={{ left: x(index) / 10 + '%' }}>
        {scale(value) != null && <i style={{ top: y(scale(value)!) + '%' }} />}
      </div>
      <div className="absolute inset-0 flex" onMouseLeave={() => setHover(undefined)}>
        {rows.map((v, i) => {
          const text =
            date(v.HourMS) +
            ' · ' +
            period(i + d.lo) +
            ' · ruch ' +
            (v.Total < 0 ? '—' : v.Moving) +
            ' · prognoza ' +
            number(v.Forecast, 1)
          return (
            <button
              key={i}
              aria-pressed={i + d.lo === d.slot}
              aria-label={text}
              className="relative min-w-0 flex-1"
              onMouseEnter={() => setHover(i)}
              onClick={() => d.seek(v.HourMS)}
            >
              {(rows.length <= 36
                ? i % tickEvery === 0
                : (!i || dates[d.lo + i] !== dates[d.lo + i - 1]) &&
                  dayTicks.indexOf(dates[d.lo + i]) % dayStep === 0) && (
                <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] subtle">
                  {rows.length <= 36 ? time(v.HourMS) : date(v.HourMS).slice(0, -5)}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {hover != null && (
        <div
          className="pointer-events-none absolute top-0 panel p-2 shadow-panel"
          style={
            index < rows.length / 2 ? { left: x(index) / 10 + '%' } : { right: 100 - x(index) / 10 + '%' }
          }
        >
          {date(value.HourMS)} · {time(value.HourMS)}
          <br />
          Ruch {relative ? number(scale(value), 1) + '%' : value.Total < 0 ? '—' : value.Moving} · prognoza{' '}
          {number(value.Forecast, 1)}
          <br />
          Wczoraj {number(value.PreviousMoving)}
          {ref &&
            ' · przypięta ' +
              (relative
                ? number(scale(ref[index]), 1) + '%'
                : ref[index].Total < 0
                  ? '—'
                  : ref[index].Moving)}
        </div>
      )}
    </div>
  )
}
export function Timeline({ d }: { d: Dashboard }) {
  const [mode, setMode] = useState('line')
  const chart = d.view === 'forecast' || (d.restricted && mode === 'donut') ? 'line' : mode
  const relative = d.comparison && d.view !== 'forecast'
  return (
    <footer className="flex h-full flex-col border-t bg-card">
      {d.expanded && (
        <>
          <div className="dockhead">
            <div className="flex items-center gap-2 font-semibold text-sm text-foreground">
              <ChartNoAxesCombined size={17} className="text-primary" />
              <select
                className="bg-card"
                aria-label="Wykres"
                disabled={d.view === 'forecast'}
                value={chart}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="line">Ruch w czasie</option>
                <option value="bars">Aktywność</option>
                {!d.restricted && <option value="donut">Struktura ruchu</option>}
              </select>
            </div>
            {chart === 'line' && (
              <>
                <span>
                  <i className="bg-primary" /> {relative ? 'Udział w ruchu' : 'Obserwacja'}
                </span>
                {!relative && (
                  <span>
                    <i className="bg-[#44cbb0]" /> Prognoza
                  </span>
                )}
                {d.comparison && (
                  <button className="text-violet-400" onClick={() => d.setComparison(null)}>
                    {label(d.comparison.filter)} ×
                  </button>
                )}
                {d.view === 'forecast' && (
                  <span>
                    <i className="bg-[#efb765]" /> P10–P90　
                    <i className="bg-muted-foreground" /> Wczoraj
                  </span>
                )}
              </>
            )}
            <div className="segments ml-auto">
              {[1, 7, 30].map((n, i) => {
                const range = windowFor(dates, d.slot, n)
                return (
                  <button
                    key={n}
                    aria-pressed={new Set(dates.slice(d.lo, d.hi + 1)).size === n}
                    onClick={() => d.focus(d.filter, undefined, range)}
                  >
                    {['Dzień', 'Tydzień', 'Miesiąc'][i]}
                  </button>
                )
              })}
            </div>
          </div>
          {chart === 'line' ? (
            <Chart d={d} />
          ) : (
            <div className="dock-detail min-h-0 flex-1 overflow-auto">
              {chart === 'bars' ? <Rhythm d={d} /> : <Movement d={d} />}
            </div>
          )}
        </>
      )}
      <div className="flex h-12 shrink-0 items-center gap-3 px-5 max-sm:gap-1 max-sm:px-2">
        <Button
          size="icon-sm"

          aria-label={d.playing ? 'Wstrzymaj' : 'Odtwórz'}
          onClick={d.play}
        >
          {d.playing ? <Pause /> : <Play />}
        </Button>
        <select
          aria-label="Tempo"
          className="bg-card"
          value={d.speed}
          onChange={(e) => d.setSpeed(Number(e.target.value))}
        >
          {[1, 10, 60, 300, 1800, 7200].map((v) => (
            <option key={v} value={v}>
              {v}×
            </option>
          ))}
        </select>
        <div>
          <b>{time(d.now, true)}</b>
          <p className="subtle text-[10px]">{date(d.now)} · NYC</p>
        </div>
        <input
          aria-label="Godzina"
          className="min-w-0 flex-1 accent-primary h-1"
          type="range"
          min={hours[d.lo]}
          step={1000}
          max={hours[d.hi] + hour - 1}
          value={Math.floor(d.now / 1000) * 1000}
          onChange={(e) => d.seek(Number(e.target.value))}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-expanded={d.expanded}
          aria-label="Wykres czasu"
          onClick={() => d.setExpanded(!d.expanded)}
        >
          {d.expanded ? <ChevronDown /> : <ChevronUp />}
        </Button>
      </div>
    </footer>
  )
}
