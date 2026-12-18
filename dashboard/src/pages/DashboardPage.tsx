import { ArrowLeft } from 'lucide-react'
import { useDashboard } from '../hooks/useDashboard'
import { Toolbar } from '../components/Toolbar'
import { Timeline } from '../components/Timeline'
import { Button } from '../components/ui/button'
import { MapView } from '../views/MapView'
import { DeviceView } from '../views/DeviceView'
import { ActivityView } from '../views/ActivityView'
const titles = {
  traces: 'Ruch populacji',
  density: 'Gęstość populacji',
  device: 'Profil telefonu',
  forecast: 'Prognozy',
}

export function DashboardPage() {
  const d = useDashboard()
  const title = d.review ? 'Dowód GPS' : d.cell ? 'Szczegóły strefy' : titles[d.mode]
  const section = [d.mode, d.cell, d.phone.id, d.review?.source_id].join('/')
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <Toolbar d={d} />
      <main className="flex min-h-0 flex-1 flex-row">
        <aside className="inspector flex shrink-0 flex-col border-r bg-card" aria-label="Szczegóły">
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-3">
            <h1 key={title} className="reveal text-sm font-semibold">
              {title}
            </h1>
            {(d.review || d.cell) && (
              <Button size="icon-sm" variant="ghost" aria-label="Wróć" onClick={() => d.changeMode(d.mode)}>
                <ArrowLeft />
              </Button>
            )}
          </div>
          <div
            key={section}
            className="reveal min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
          >
            {d.mode === 'device' ? <DeviceView d={d} /> : <ActivityView d={d} />}
          </div>
        </aside>
        <MapView d={d} />
      </main>
      <Timeline d={d} />
    </div>
  )
}
