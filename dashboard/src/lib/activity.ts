import type { Segment, Block, Rule } from './groups.ts'
import { occupations } from './groups.ts'

export const axes = { age: 'Wiek', occupation: 'Zajęcie', nationality: 'Narodowość' }
export function segmentName(s: Segment) {
  if (s.Axis === 'age') return s.Value + ' lat'
  if (s.Axis === 'occupation') return occupations[s.Value] ?? 'Pozostałe zajęcia'
  if (!/^[A-Z]{2}$/.test(s.Value)) return s.Value === 'Pozostałe' ? 'Pozostałe narodowości' : s.Value
  return new Intl.DisplayNames('pl', { type: 'region' }).of(s.Value) ?? s.Value
}
export type Cell = {
  Start: number
  End: number
  Category: string
  Area: string
  Period: string
  DayType: string
  Visits: number
  Minutes: number
  MorningCount: number
  MorningMinutes: number
}
export type Report = { Overview?: import('./release').Analysis; SQL: string; Size: number; Cells: Cell[] }
export const metrics = {
  frequency: ['Częstość wizyt', 'wizyt / 100 osób / tydz.'],
  parks: ['Wizyty w pobliżu parków', 'wizyt / 100 osób / tydz.'],
  duration: ['Średni czas wizyty', 'min / wizytę'],
  popularity: ['Popularność kategorii', '% wizyt'],
  rhythm: ['Profil dnia', '% wizyt'],
  days: ['Dni robocze i weekend', 'wizyt / 100 osób / dzień'],
  morning: ['Pierwsza poranna wizyta', 'czas lokalny'],
}
export type Metric = keyof typeof metrics
export function total(
  cells: Cell[],
  field: 'Visits' | 'Minutes' | 'MorningCount' | 'MorningMinutes' = 'Visits',
) {
  return cells.reduce((n, c) => n + c[field], 0)
}
export function measure(r: Report, metric: Metric, cells = r.Cells) {
  if (metric === 'morning')
    return total(cells, 'MorningCount') ? total(cells, 'MorningMinutes') / total(cells, 'MorningCount') : null
  const visits = total(cells)
  if (!visits) return null
  if (metric === 'days') {
    const days = new Set(cells.map((c) => c.DayType))
    const exposure = days.size === 2 ? 7 : days.has('Weekend') ? 2 : 5
    return (visits * 100) / r.Size / new Set(cells.map((c) => c.Start)).size / exposure
  }
  if (metric === 'duration') return total(cells, 'Minutes') / visits
  if (metric === 'frequency' || metric === 'parks')
    return (visits * 100) / r.Size / new Set(cells.map((c) => c.Start)).size
  return (visits * 100) / total(r.Cells)
}
// Use the same weeks and categories, including when a filter leaves gaps on one side.
export function matchReports(reports: Report[], metric: Metric) {
  const key = (c: Cell) => c.Start + '|' + c.Category
  const available = reports.map((r) => {
    if (metric === 'days') {
      const work = new Set(r.Cells.filter((c) => c.DayType === 'Pon.–pt.').map(key))
      const weekend = new Set(r.Cells.filter((c) => c.DayType === 'Weekend').map(key))
      return r.Cells.filter((c) => c.DayType && work.has(key(c)) && weekend.has(key(c)))
    }
    return r.Cells.filter((c) => metric !== 'morning' || c.MorningCount > 0)
  })
  const keys = available.map((cells) => new Set(cells.map(key)))
  return reports.map((r, i) => ({
    ...r,
    Cells: available[i].filter((c) => keys.every((k) => k.has(key(c)))),
  }))
}

export function allVisits(node: Block | Rule): boolean {
  if ('children' in node) return node.children.length === 1 && allVisits(node.children[0])
  return node.field === 'category' && node.op === '=' && node.value === 'Wszystkie'
}
