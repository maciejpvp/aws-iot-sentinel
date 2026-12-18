import { categories, cohorts, places, type Filter } from '../lib/release'
export function label(f: Filter) {
  return (
    [
      f.origin && f.origin + ' →',
      f.region,
      f.place && places[f.place]?.Name,
      f.cohort && cohorts[f.cohort]?.Name,
      f.movement && categories[f.movement].label,
      f.cells && 'Pola · ' + f.cells.length,
      f.device,
    ]
      .filter(Boolean)
      .join(' · ') || 'Manhattan'
  )
}
