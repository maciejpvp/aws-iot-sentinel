export type Range = [number, number]
export function windowFor(dates: string[], slot: number, length: number): Range {
  const days = [...new Set(dates)]
  const first = Math.max(0, days.indexOf(dates[slot]) - length + 1)
  return [dates.indexOf(days[first]), dates.lastIndexOf(days[Math.min(days.length, first + length) - 1])]
}
export function activityByHour<T extends { Total: number; Moving: number; HourMS: number }>(
  rows: T[],
  localHour: (t: number) => number,
) {
  const bins = Array.from({ length: 24 }, () => ({ moving: 0, total: 0, times: [] as number[] }))
  for (const row of rows) {
    if (row.Total <= 0) continue
    const bin = bins[localHour(row.HourMS)]
    bin.total += row.Total
    bin.moving += row.Moving
    bin.times.push(row.HourMS)
  }
  return bins
}

// Compare like-for-like hourly classifications, excluding hours missing on either side.
export function sharedMovement(rows: Record<string, string>[], id: string) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (!row[id]) continue
    for (const [other, kind] of Object.entries(row)) {
      if (other !== id && kind === row[id]) counts.set(other, (counts.get(other) ?? 0) + 1)
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])
}

export function busiestHour(rows: { HourMS: number; Total: number; Moving: number }[]) {
  return rows.reduce((best, row) =>
    row.Total > 0 && (best.Total <= 0 || row.Moving >= best.Moving) ? row : best,
  ).HourMS
}
