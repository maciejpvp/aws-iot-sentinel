export type Range = [number, number]
export function windowFor(dates: string[], slot: number, length: number): Range {
  const days = [...new Set(dates)]
  const first = Math.max(0, days.indexOf(dates[slot]) - length + 1)
  return [dates.indexOf(days[first]), dates.lastIndexOf(days[Math.min(days.length, first + length) - 1])]
}
export function activityByHour<T extends { Classified: number; Moving: number; HourMS: number }>(
  rows: T[],
  localHour: (t: number) => number,
) {
  const bins = Array.from({ length: 24 }, () => ({ moving: 0, total: 0, times: [] as number[] }))
  for (const row of rows) {
    if (row.Classified <= 0) continue
    const bin = bins[localHour(row.HourMS)]
    bin.total += row.Classified
    bin.moving += row.Moving
    bin.times.push(row.HourMS)
  }
  return bins
}

// Compare like-for-like hourly classifications, excluding hours missing on either side.
export function sharedMovement(rows: Record<string, string>[], id: string) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (!row[id] || row[id] === 'partial') continue
    for (const [other, kind] of Object.entries(row)) {
      if (other !== id && kind === row[id]) counts.set(other, (counts.get(other) ?? 0) + 1)
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])
}

export function busiestHour(rows: { HourMS: number; Classified: number; Moving: number }[]) {
  return rows.reduce((best, row) =>
    row.Classified > 0 && (best.Classified <= 0 || row.Moving >= best.Moving) ? row : best,
  ).HourMS
}

// Both series use the same release-wide UTC slots. Weight by classified entity-hours.
export function compareHours(a: Reading[], b: typeof a) {
  const totals = [
    { moving: 0, total: 0 },
    { moving: 0, total: 0 },
  ]
  for (const [i, row] of a.entries()) {
    if (!b[i] || availability(row, row.HourMS, false) || availability(b[i], row.HourMS, false)) continue
    for (const [j, v] of [row, b[i]].entries()) {
      totals[j].moving += v.Moving
      totals[j].total += v.Classified
    }
  }
  return totals
}

type Reading = { HourMS: number; Total: number; Classified: number; Moving: number }

export function availability(row: Reading, expected: number, restricted: boolean) {
  const { Total, Classified, Moving } = row
  if (row.HourMS !== expected) return 'Niezgodna godzina'
  if (Total === -1) return restricted ? 'Brak danych lub wynik ukryty' : 'Brak danych'
  if (
    !Number.isSafeInteger(Total) ||
    !Number.isSafeInteger(Classified) ||
    !Number.isSafeInteger(Moving) ||
    Moving < 0 ||
    Moving > Classified ||
    Classified > Total
  )
    return 'Nieprawidłowy wynik'
  if (!Total) return 'Brak obserwacji w filtrze'
  return Classified ? null : 'Brak klasyfikacji'
}

export function timelineValues(rows: Reading[], slots: number[], relative: boolean) {
  return rows.map((r, i) =>
    availability(r, slots[i], false) ? null : relative ? (100 * r.Moving) / r.Classified : r.Moving,
  )
}

// The right edge belongs to the final second of the half-open window.
export function timeAt(fraction: number, start: number, end: number) {
  const offset = Math.floor((fraction * (end - start)) / 1000) * 1000
  return Math.max(start, Math.min(end - 1000, start + offset))
}
