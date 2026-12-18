import { ChevronDown, ChevronUp, ArrowLeft } from 'lucide-react'
import { useDashboard } from '../hooks/useDashboard'
import { Toolbar } from '../components/Toolbar'
import { Timeline } from '../components/Timeline'
import { Button } from '../components/ui/button'
import { MapView } from '../views/MapView'
import { DeviceView } from '../views/DeviceView'
import { ActivityView } from '../views/ActivityView'
import { period } from '../lib/release'

export function DashboardPage() {
  const d = useDashboard()
  const title = d.review
    ? 'Dowód GPS'
    : d.cell
      ? 'Szczegóły strefy'
      : d.mode === 'device'
        ? 'Profil telefonu'
        : d.mode === 'forecast'
          ? 'Prognozy'
          : d.mode === 'density'
            ? 'Gęstość populacji'
            : 'Ruch populacji'
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <Toolbar d={d} />
      <main className="relative flex min-h-0 flex-1 flex-col">
        <MapView d={d} />
        <aside
          key={d.mode + (d.cell ?? '') + d.phone.id + !!d.review}
          className="dock panel max-[720px]:static max-[720px]:shrink-0"
          aria-label={title}
        >
          <div className="sticky top-0 z-10 flex items-center bg-card px-1">
            {(d.review || d.cell) && (
              <Button size="icon-sm" variant="ghost" aria-label="Wróć" onClick={() => d.changeMode(d.mode)}>
                <ArrowLeft />
              </Button>
            )}
            <Button
              aria-expanded={d.open}
              variant="ghost"
              className="h-9 flex-1 justify-between px-1.5 text-xs font-semibold"
              onClick={() => d.setOpen(!d.open)}
            >
              {title}
              <span className="flex items-center gap-2 text-muted-foreground">
                {!d.open && (d.mode === 'device' ? d.phone.id : period(d.slot))}
                {d.open ? <ChevronUp /> : <ChevronDown />}
              </span>
            </Button>
          </div>
          {d.open && (
            <div className="divide-y border-t">
              {d.mode === 'device' ? <DeviceView d={d} /> : <ActivityView d={d} />}
            </div>
          )}
        </aside>
      </main>
      <Timeline d={d} />
    </div>
  )
}
