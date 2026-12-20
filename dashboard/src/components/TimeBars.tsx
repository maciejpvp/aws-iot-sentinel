import { useState } from 'react'

type Bar = { value: number; label: string; detail: string; tick: string }
export const hourLabel = (h: number) =>
  String(h).padStart(2, '0') + ':00–' + String(h + 1).padStart(2, '0') + ':00'

export function TimeBars({
  name,
  bars,
  counts = false,
  scale,
}: {
  name: string
  bars: Bar[]
  counts?: boolean
  scale?: number
}) {
  const [picked, pick] = useState<number>()
  const [hover, preview] = useState<number>()
  const peak = Math.max(...bars.map((b) => b.value))
  const selected = picked ?? bars.findIndex((b) => b.value === peak)
  const index = hover ?? selected
  const current = bars[index]
  return (
    <div className="time-bars">
      <div role="group" aria-label={name} onMouseLeave={() => preview(undefined)}>
        {bars.map(({ label, detail, value, tick }, i) => (
          <button
            key={i}
            aria-label={label + ' · ' + detail}
            data-current={i === index}
            aria-pressed={i === picked}
            tabIndex={i === index ? 0 : -1}
            onMouseEnter={() => preview(i)}
            onClick={() => pick(i === picked ? undefined : i)}
            onFocus={() => preview(i)}
            onBlur={() => preview(undefined)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                pick(undefined)
                preview(undefined)
                return
              }
              const keys: Record<string, number> = {
                ArrowRight: i + 1,
                ArrowLeft: i - 1,
                Home: 0,
                End: bars.length - 1,
              }
              const target = keys[e.key]
              if (!bars[target]) return
              e.preventDefault()
              e.currentTarget.parentElement!.querySelectorAll('button')[target].focus()
            }}
          >
            {counts && value > 0 && <b>{value}</b>}
            <i style={{ height: value ? 'max(2px,' + (value / (scale || peak)) * 65 + '%)' : 0 }} />
            <small>{tick}</small>
          </button>
        ))}
      </div>
      <div className="bar-reading" aria-live="polite">
        <strong>{current.label}</strong>
        <span>{current.detail}</span>
      </div>
    </div>
  )
}
