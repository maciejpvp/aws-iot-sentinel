import { matchRoutes, replace, type RouteObject } from 'react-router'

export const paths = {
  overview: '/',
  groups: '/groups',
  people: '/people',
  places: '/places',
  flows: '/flows',
  links: '/links',
  map: '/map',
  forecast: '/forecast',
} as const
export type View = keyof typeof paths

export const slugs: Record<string, string> = {
  'Mapa i ranking': 'map',
  'Rytm tygodnia': 'weekly',
  Prognoza: 'forecast',
  Przemieszczenia: 'movement',
  Miejsca: 'places',
  Podsumowanie: 'summary',
  Przejazdy: 'trips',
  'Powtarzalne trasy': 'routes',
  Powiązania: 'links',
  Prognozy: 'forecast',
  'Cały okres': 'all',
  'Bieżąca godzina': 'hour',
  Mapa: 'map',
  Ranking: 'ranking',
  'Miejsca OSM': 'osm',
  Skupiska: 'clusters',
  Wszystkie: 'all',
  '100 m – <1 km': 'short',
  'Od 1 km': 'long',
  Współobecność: 'encounters',
  'Zgodność ruchu': 'movement',
  Osoby: 'people',
  'Grupy wieku': 'ages',
  'Prognoza ruchu': 'movement',
  Grupy: 'list',
  Statystyki: 'stats',
  'Kreator grup': 'builder',
  Porównanie: 'compare',
  Telefon: 'phone',
  Trasy: 'routes',
  Więcej: 'more',
  Rytm: 'rhythm',
  Dni: 'days',
  Tygodnie: 'weeks',
  Historia: 'history',
}

export function availableViews(simulation: boolean) {
  return (Object.keys(paths) as View[]).filter(
    (view) => simulation || !['people', 'links', 'flows'].includes(view),
  )
}

const children: Record<View, string[]> = {
  overview: ['overview/:tab'],
  groups: [':mode/:tab/:groupId?'],
  people: ['hour', 'all', ':personId/:tab?', ':personId/places/:stayId/:period?'],
  map: [':layer', 'people/:personId/:kind/:itemId/:destination?'],
  places: [':tab'],
  flows: [':tab'],
  links: [':tab'],
  forecast: [':tab'],
}

export function viewRoutes(simulation: boolean, screens?: Record<View, React.ComponentType>): RouteObject[] {
  return availableViews(simulation).map((id) => ({
    id,
    path: paths[id],
    children: [
      { index: true, Component: screens?.[id] },
      ...children[id].map((path) => ({ path, Component: screens?.[id] })),
    ],
  }))
}
export const fallback = { path: '*', loader: () => replace(paths.overview) }

const routes = viewRoutes(true)
export function dashboardPath(path: string | null) {
  if (!path || !/^\/(?![\/\\])/.test(path) || /[\r\n#]/.test(path)) return '/'
  const url = new URL(path, 'https://dashboard.invalid')
  if (
    url.pathname.startsWith('//') ||
    !matchRoutes(routes, url.pathname) ||
    ['code', 'state', 'error'].some((k) => url.searchParams.has(k))
  )
    return '/'
  return url.pathname + url.search
}

export type Patch = Record<string, string | number | boolean | undefined | string[]>
export function patchQuery(query: URLSearchParams, patch: Patch) {
  for (const [key, value] of Object.entries(patch)) {
    query.delete(key)
    if (Array.isArray(value)) value.forEach((v) => query.append(key, v))
    else if (value !== undefined && value !== false && value !== '')
      query.set(key, value === true ? '1' : String(value))
  }
}
