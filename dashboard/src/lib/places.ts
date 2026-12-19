import type { Profile } from './types'

export function placeName(profile: Profile, id: string) {
  if (!id) return 'Otwarta wizyta'
  const match = profile.labels?.[id]
  if (!match?.name) return 'Nieznane miejsce'
  return (match.confirmed ? '✓ ' : '≈ ') + match.name
}

export function placeDetails(profile: Profile, id: string) {
  const match = profile.labels?.[id]
  const status = match?.name
    ? match.confirmed ? 'Dopasowanie OSM' : 'Przybliżenie'
    : 'Brak dopasowania'
  return status + ' · ID ' + id
}
