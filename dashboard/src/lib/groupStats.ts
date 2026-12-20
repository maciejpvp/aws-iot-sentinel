import type { Analysis } from './release.ts'

type Value = number | null
export type Routines = {
  Size: number
  Visits: Value
  Places: Value
  Minutes: Value
  Trips: Value
  TripMinutes: Value
  Kilometres: Value
  Routes: Value
  Exit: Value
  WeekdayExit: Value
  WeekendExit: Value
  Return: Value
  Departures: Value[]
  ByDay: Value[]
  Areas: Record<string, { People: number; Visits: number; Minutes: number }>
}

export const topics = {
  all: 'Wszystkie statystyki',
  area: 'Wizyty w rejonie',
  home: 'Wyjścia i powroty do domu',
  trips: 'Przejazdy i rutyny',
  stops: 'Postoje i miejsca',
  motion: 'Ruch w ciągu tygodnia',
  forecast: 'Prognoza ruchu',
}

export function areaStats(r: Pick<Routines, 'Areas' | 'Size'>, area: string) {
  const row = r.Areas[area]
  return row
    ? {
        frequency: (100 * row.Visits) / r.Size,
        reach: (100 * row.People) / r.Size,
        minutes: row.Minutes / row.Visits,
      }
    : null
}
export function activityShare(series: Pick<Analysis['Series'][number], 'Classified' | 'Moving'>[]) {
  let total = 0,
    moving = 0
  for (const s of series)
    if (s.Classified > 0) {
      total += s.Classified
      moving += s.Moving
    }
  return total ? (100 * moving) / total : null
}

// Preserve UTC slot indices for both the timeline and the weekly chart.
export function sharedHours<T extends { Classified: number; Total: number; Moving: number }>(a: T[], b: T[]) {
  return a.map((row, i) =>
    row.Classified > 0 && b[i]?.Classified > 0 ? row : { ...row, Total: -1, Classified: 0, Moving: 0 },
  )
}
