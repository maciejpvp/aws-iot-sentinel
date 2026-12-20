import { meanClock } from './trips.ts'
import type { Stay } from './types.ts'

const bucket = () => ({ ms: 0, days: 0, active: 0 })
type Period = { start: number; last: number; ms: number; days: number }

export function stayAverages(total: number, days: number) {
  const day = days ? total / days : 0
  return { day, week: days >= 7 ? day * 7 : null }
}

export function staySummary(
  visits: Stay[],
  slots: number[],
  date: (ms: number) => string,
  localMinute: (ms: number) => number,
) {
  const hour = 3600000
  const days: Period[] = [],
    weeks: Period[] = []
  const weekdays = Array.from({ length: 7 }, bucket),
    hours = Array.from({ length: 24 }, bucket)
  const ordered = visits.toSorted((a, b) => a.start_ms - b.start_ms)
  let cursor = 0,
    previous = '',
    weekday = 0
  const seen = new Set<number>(),
    active = new Set<number>()
  for (const start of slots) {
    const key = date(start)
    if (key !== previous) {
      previous = key
      weekday = (new Date(key).getUTCDay() + 6) % 7
      seen.clear()
      active.clear()
      days.push({ start, last: start, ms: 0, days: 1 })
      if (!weeks.length || weekday === 0) weeks.push({ start, last: start, ms: 0, days: 0 })
      weeks.at(-1)!.days++
      weekdays[weekday].days++
    }
    const day = days.at(-1)!,
      week = weeks.at(-1)!
    week.last = day.last = start
    const h = Math.floor(localMinute(start) / 60)
    if (!seen.has(h)) hours[h].days++
    seen.add(h)
    let ms = 0
    while (cursor < ordered.length && ordered[cursor].start_ms < start + hour) {
      const visit = ordered[cursor]
      ms += Math.max(0, Math.min(start + hour, visit.end_ms) - Math.max(start, visit.start_ms))
      if (visit.end_ms > start + hour) break
      cursor++
    }
    if (!ms) continue
    if (!day.ms) weekdays[weekday].active++
    // A repeated local hour during the autumn clock change is still one day.
    if (!active.has(h)) hours[h].active++
    active.add(h)
    day.ms += ms
    week.ms += ms
    weekdays[weekday].ms += ms
    hours[h].ms += ms
  }
  return {
    days: days.reverse(),
    weeks: weeks.reverse(),
    weekdays,
    hours,
    history: ordered.reverse(),
    arrival: meanClock(visits.filter((v) => !v.clipped_start).map((v) => localMinute(v.start_ms))),
    departure: meanClock(visits.filter((v) => !v.clipped_end).map((v) => localMinute(v.end_ms))),
  }
}
