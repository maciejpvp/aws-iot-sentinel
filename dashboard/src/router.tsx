import { createBrowserRouter, useOutletContext } from 'react-router'
import type { ComponentType } from 'react'
import { Loading, LoadError } from './components/Startup'
import { DashboardPage } from './pages/DashboardPage'
import { manifest } from './lib/release'
import type { Dashboard } from './hooks/useDashboard'
import { loadAnalysis, inputs } from './lib/navigation'
import { fallback, viewRoutes } from './routes'
import { ForecastView, GeographyView, LinksView, PeopleView, FlowsView } from './views/Explore'
import { Groups } from './views/Groups'
import { MapView } from './views/MapView'

function screen(View: ComponentType<{ d: Dashboard }>) {
  return function Screen() {
    return <View d={useOutletContext<Dashboard>()} />
  }
}

export const router = createBrowserRouter([
  {
    path: '/',
    Component: DashboardPage,
    loader: loadAnalysis,
    HydrateFallback: Loading,
    ErrorBoundary: LoadError,
    shouldRevalidate: ({ currentUrl, currentParams, nextUrl, nextParams }) => {
      try {
        return (
          (currentUrl.pathname !== nextUrl.pathname &&
            (currentParams.mode === 'discovered' ||
              nextParams.mode === 'discovered' ||
              currentUrl.searchParams.has('discovery_id') ||
              nextUrl.searchParams.has('discovery_id'))) ||
          ['discovery_id', 'week', 'release', 'compare_group', 'episode'].some(
            (k) => currentUrl.searchParams.get(k) !== nextUrl.searchParams.get(k),
          ) ||
          JSON.stringify(inputs(currentUrl, currentParams)) !== JSON.stringify(inputs(nextUrl, nextParams))
        )
      } catch {
        return true
      }
    },
    children: [
      ...viewRoutes(!!manifest, {
        overview: screen(GeographyView),
        groups: screen(Groups),
        people: screen(PeopleView),
        places: screen(GeographyView),
        flows: screen(FlowsView),
        links: screen(LinksView),
        map: screen(MapView),
        forecast: screen(ForecastView),
      }),
      fallback,
    ],
  },
])
