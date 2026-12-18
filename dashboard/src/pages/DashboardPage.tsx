import { useState } from 'react'
import { MotionConfig } from 'framer-motion'
import { PanelRightClose, X, Clock3 } from 'lucide-react'
import { useDashboard } from '../hooks/useDashboard'
import { Toolbar } from '../components/Toolbar'
import { Context, views } from '../components/Context'
import { Explore } from '../views/Explore'
import { Timeline, RangePicker } from '../components/Timeline'
import { Button } from '../components/ui/button'
import { MapView } from '../views/MapView'
import { DeviceView } from '../views/DeviceView'
import { ActivityView } from '../views/ActivityView'
import { label } from '../components/Relations'
import { boundary, manifest, workspace } from '../lib/release'

function Splitter({
  vertical,
  size,
  resize,
  min,
  max,
}: {
  vertical?: boolean
  size: number
  resize: (n: number) => void
  min: number
  max: number
}) {
  const change = (n: number) => resize(Math.min(max, Math.max(min, n)))
  return (
    <div
      role="separator"
      aria-label={vertical ? 'Szerokość panelu' : 'Wysokość wykresu'}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      tabIndex={0}
      className={
        'absolute z-10 touch-none hover:bg-primary/60 focus:bg-primary/60 ' +
        (vertical ? 'inset-y-0 -right-1 w-2 cursor-col-resize' : 'inset-x-0 -top-1 h-2 cursor-row-resize')
      }
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          change(vertical ? e.clientX : innerHeight - e.clientY)
      }}
      onKeyDown={(e) => {
        if (e.key.startsWith('Arrow')) {
          e.preventDefault()
          change(size + (['ArrowRight', 'ArrowUp'].includes(e.key) ? 16 : -16))
        }
      }}
    />
  )
}
export function DashboardPage() {
  const d = useDashboard()

  const [width, setWidth] = useState(218)
  const [height, setHeight] = useState(242)
  const title = d.review ? 'Dowód GPS' : d.phone ? (d.person ? 'Osoba' : 'Urządzenie') : 'Inspektor'
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh flex-col overflow-hidden">
        <Toolbar d={d} />
        {d.error && (
          <p role="alert" className="bg-card p-2 text-destructive">
            Nie udało się pobrać danych. Ponów wybór.
          </p>
        )}
        <main className="flex min-h-0 flex-1 relative" aria-busy={d.busy}>
          <aside className="leftpane bg-card relative border-r" hidden={!d.left} style={{ width }}>
            <div className="h-full overflow-auto divide-y">
              <Context d={d} />
            </div>
            <Splitter vertical size={width} resize={setWidth} min={195} max={320} />
          </aside>
          <div className="min-w-0 flex flex-col flex-1">
            <div className="min-h-0 flex flex-1">
              <div className="canvas flex flex-col min-w-0 flex-1">
                <div className="pagehead">
                  <div>
                    <h1>{views[d.view][0]}</h1>
                    <p className="subtle flex items-center gap-1.5">
                      <Clock3 size={12} />
                      {boundary(d.sampleNow.HourMS)} {workspace.timezone} · <span className="truncate">{label(d.filter)}</span>
                      {!manifest && ' ≥ ' + workspace.minimum}
                    </p>
                  </div>
                  <RangePicker d={d} />
                </div>
                {d.view === 'map' ? (
                  <MapView d={d} />
                ) : (
                  <div className="content stack" key={d.view + JSON.stringify(d.filter)}>
                    <Explore d={d} />
                  </div>
                )}
              </div>
              <aside className="inspector bg-card border-l flex flex-col" hidden={!d.panel}>
                <div className="between border-b px-4 h-12 shrink-0">
                  <h2 className="flex items-center gap-2">
                    <PanelRightClose size={15} />
                    {title}
                  </h2>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Ukryj inspektor"
                    onClick={() => d.setPanel(false)}
                  >
                    <X />
                  </Button>
                </div>
                <div className="overflow-auto divide-y" key={title + JSON.stringify(d.filter)}>
                  {d.phone ? <DeviceView d={d} /> : <ActivityView d={d} />}
                </div>
              </aside>
            </div>
            <div className="relative shrink-0 max-h-[43dvh]" style={{ height: d.expanded ? height : 48 }}>
              {d.expanded && <Splitter size={height} resize={setHeight} min={185} max={480} />}
              <Timeline d={d} />
            </div>
          </div>
        </main>
      </div>
    </MotionConfig>
  )
}
