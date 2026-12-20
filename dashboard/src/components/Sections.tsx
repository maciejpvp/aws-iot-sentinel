import type { View } from '../routes'
import type { Dashboard } from '../hooks/useDashboard'

export function sections(view: View, profile: boolean, restricted: boolean, simulation: boolean) {
  switch (view) {
    case 'overview':
      return restricted
        ? ['Mapa i ranking', 'Rytm tygodnia', 'Prognoza']
        : ['Mapa i ranking', 'Rytm tygodnia', 'Przemieszczenia', simulation ? 'Miejsca' : 'Prognoza']
    case 'people':
      return restricted
        ? []
        : profile
          ? ['Podsumowanie', 'Przejazdy', 'Powtarzalne trasy', 'Miejsca', 'Powiązania', 'Prognozy']
          : ['Cały okres', 'Bieżąca godzina']
    case 'places':
      return restricted
        ? ['Mapa', 'Ranking']
        : simulation
          ? ['Mapa', 'Miejsca OSM', 'Skupiska']
          : ['Mapa', 'Skupiska']
    case 'flows':
      return restricted ? [] : ['Wszystkie', '100 m – <1 km', 'Od 1 km']
    case 'links':
      return restricted
        ? []
        : profile
          ? ['Współobecność', 'Zgodność ruchu', 'Miejsca']
          : ['Osoby', 'Grupy wieku', 'Miejsca']
    case 'forecast':
      return ['Prognoza ruchu', 'Rytm tygodnia']
    default:
      return []
  }
}

export function Sections<T extends string>({
  items,
  value,
  change,
  label,
  disabled,
}: {
  items: readonly T[]
  value: T
  change: (item: T) => void
  label: string
  disabled?: (item: T) => boolean
}) {
  return (
    <div role="group" aria-label={label} className="tabs section-tabs">
      {items.map((item) => (
        <button
          key={item}
          disabled={disabled?.(item)}
          aria-pressed={item === value}
          onClick={() => change(item)}
        >
          {item}
        </button>
      ))}
    </div>
  )
}

export function ViewSections({ d }: { d: Dashboard }) {
  if (!d.sections.length) return null
  return <Sections items={d.sections} value={d.section} change={d.showSection} label="Sekcje widoku" />
}
