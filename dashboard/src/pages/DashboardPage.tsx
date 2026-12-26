import { DiscoveryUnavailable } from '../views/Discovery'
import { Outlet, useLoaderData } from 'react-router'
import type { loadAnalysis } from '../lib/navigation'
import { release } from '../lib/auth'
import { useSyncExternalStore, useState, useEffect, useRef } from 'react'
import { MotionConfig } from 'framer-motion'
import { PanelRightClose, X } from 'lucide-react'
import { useDashboard } from '../hooks/useDashboard'
import { ViewSections } from '../components/Sections'
import { Toolbar } from '../components/Toolbar'
import { Context, Scope } from '../components/Context'
import { GroupInspector } from '../views/Groups'
import { Timeline } from '../components/Timeline'
import { Button } from '../components/ui/button'
import { SpatialDetail } from '../views/MapView'
import { DeviceView } from '../views/DeviceView'
import { ActivityView } from '../views/ActivityView'
import { Dialog, DialogContent } from '../components/ui/dialog'

function watchRelease(update: () => void) {
  window.addEventListener('release-stale', update)
  return () => window.removeEventListener('release-stale', update)
}

function ReleaseWarning() {
  const stale = useSyncExternalStore(watchRelease, () => release.stale)
  return stale ? (
    <div role="status" className="bg-amber-100 px-3 py-1 text-center text-sm text-amber-950">
      Nie udało się potwierdzić aktualności danych. Widok korzysta z kopii wydania {release.id}.
    </div>
  ) : null
}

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
    >
      <span className="absolute left-1/2 top-1/2 size-6 -translate-1/2 touch-none" />
    </div>
  )
}
export function DashboardPage() {
  const d = useDashboard(useLoaderData<typeof loadAnalysis>())

  const [width, setWidth] = useState(198)
  const [height, setHeight] = useState(220)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (d.panel && (d.selected || innerWidth < 1180))
      panel.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [d.panel, d.selected?.id])
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector('[role=dialog]')) return
      if (e.key === 'Tab' && d.panel && innerWidth < 1180 && panel.current) {
        const controls = panel.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled,[tabindex="-1"]),select,input,summary,a[href]',
        )
        const first = controls[0],
          last = controls[controls.length - 1]
        if (document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
        }
      }
      if (e.key !== 'Escape') return
      if (d.left && innerWidth < 960) d.setLeft(false)
      else if (d.review || d.panel) d.closePanel()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [d])
  useEffect(() => {
    const mobile = matchMedia('(max-width: 959px)')
    const resize = () => {
      if (mobile.matches) d.setLeft(false)
    }
    mobile.addEventListener('change', resize)
    return () => mobile.removeEventListener('change', resize)
  }, [d.setLeft])
  const title = d.selected
    ? 'Zaznaczenie'
    : d.review
      ? 'Dowód GPS'
      : d.phone
        ? d.person
          ? 'Osoba'
          : 'Urządzenie'
        : 'Inspektor'
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh flex-col overflow-hidden">
        <Toolbar d={d} />
        <ReleaseWarning />
        <Dialog
          open={!!d.conflict}
          onOpenChange={(open) => {
            if (!open) d.setConflict(undefined)
          }}
        >
          <DialogContent title="Zmiana zakresu analizy">
            <p>{d.conflict?.message}</p>
            <div className="between">
              <Button variant="outline" onClick={() => d.setConflict(undefined)}>
                Anuluj
              </Button>
              <Button
                onClick={() => {
                  d.setConflict(undefined)
                  d.conflict?.proceed()
                }}
              >
                Kontynuuj
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        {d.error && (
          <p role="alert" className="bg-card p-2 text-destructive">
            Nie udało się pobrać danych.{' '}
            <button className="jump" onClick={d.error}>
              Spróbuj ponownie
            </button>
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
                <Scope d={d} />
                <ViewSections d={d} />
                <div className="content stack flex-1" key={d.view + d.section}>
                  {d.discovery.missing ? <DiscoveryUnavailable d={d} /> : <Outlet context={d} />}
                </div>
              </div>
              <aside
                ref={panel}
                aria-label={title}
                className="inspector bg-card border-l flex flex-col"
                hidden={!d.panel}
              >
                <div className="between border-b px-4 h-12 shrink-0">
                  <h2 className="flex items-center gap-2">
                    <PanelRightClose size={15} />
                    {title}
                  </h2>
                  <Button variant="ghost" size="icon-xs" aria-label="Ukryj inspektor" onClick={d.closePanel}>
                    <X />
                  </Button>
                </div>
                <div
                  className="details overflow-auto divide-y"
                  key={title + d.view + JSON.stringify(d.filter)}
                >
                  {d.panel &&
                    (d.selected ? (
                      <SpatialDetail d={d} />
                    ) : d.view === 'groups' ? (
                      <GroupInspector d={d} />
                    ) : d.phone ? (
                      <DeviceView d={d} />
                    ) : (
                      <ActivityView d={d} />
                    ))}
                </div>
              </aside>
            </div>
            {!d.periodOnly && (
              <div
                className="timeline relative shrink-0 max-h-[43dvh]"
                style={{ height: d.expanded ? height : undefined }}
              >
                {d.expanded && <Splitter size={height} resize={setHeight} min={185} max={480} />}
                <Timeline d={d} />
              </div>
            )}
          </div>
        </main>
      </div>
    </MotionConfig>
  )
}
