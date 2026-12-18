import { Pause, Play, Plus, Minus, Scan } from 'lucide-react'
import { Button } from './ui/button'
import { activity, hours, start, end, date, time, manifest, phones } from '../lib/release'
import type { Dashboard } from '../hooks/useDashboard'
import { initial } from '../lib/map'
const max = Math.max(1, ...activity.map((a) => a.length))
const zone = new Intl.DateTimeFormat('en-US', { timeZone: manifest.timezone, timeZoneName: 'short' })
  .formatToParts(start)
  .find((t) => t.type === 'timeZoneName')?.value

export function Timeline({ d }: { d: Dashboard }) {
  const legends = {
    traces: [
      ['Telefon', 'size-2 rounded-full bg-primary'],
      ['Ślad · 20 min', 'w-6 border-t-2 border-dashed border-primary'],
    ],
    device: [
      ['Miejsce', 'size-2 rounded-full bg-primary'],
      ['Ślad telefonu', 'w-6 border-t-2 border-dashed border-amber-500'],
      ['GPS ± dokładność', 'size-2 rounded-full bg-blue-400'],
    ],
    forecast: [
      ['Prognoza · 250 m', 'size-2 bg-violet-400'],
      ['0 – 125+ urz. min', 'h-1 w-12 bg-linear-to-r from-secondary to-violet-400'],
    ],
    density: [
      ['Pomiar · 250 m', 'size-2 bg-primary'],
      ['0 – 125+ urz. min', 'h-1 w-12 bg-linear-to-r from-secondary to-primary'],
    ],
  }
  return (
    <footer className="shrink-0 border-t bg-card">
      <div className="flex h-20 items-center gap-5 px-4 max-sm:h-16 max-sm:gap-2 max-sm:px-2">
        <div className="flex items-center gap-3 max-sm:gap-1">
          <Button size="icon-sm" aria-label={d.playing ? 'Wstrzymaj' : 'Odtwórz'} onClick={d.play}>
            {d.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <div>
            <time className="text-base font-semibold max-sm:text-sm">{time(d.now, true)}</time>
            <p className="subtle text-[11px]">Nowy Jork · {zone}</p>
          </div>
          <Button
            size="xs"
            variant="outline"
            className="w-12"
            title="Zmień tempo odtwarzania"
            onClick={() => d.setSpeed(d.speed === 60 ? 240 : d.speed === 240 ? 960 : 60)}
          >
            {d.speed}×
          </Button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="between text-[11px] text-muted-foreground">
            <span>
              <span className="max-[370px]:hidden">Aktywne </span>komórki
              <span className="max-sm:hidden"> / godz.</span>
            </span>
            <span>{activity[d.slot].length}</span>
          </div>
          <div className="relative flex focus-within:ring-2 focus-within:ring-ring h-8 items-end gap-[3px] max-sm:h-6 max-sm:gap-px">
            {activity.map((rows, i) => (
              <span
                key={hours[i]}
                className={'flex-1 rounded-t-sm ' + (d.slot === i ? 'bg-primary' : 'bg-primary/35')}
                style={{ height: Math.max(3, (rows.length / max) * 100) + '%' }}
              />
            ))}
            <span
              style={{ left: ((d.now - start) / (end - start)) * 100 + '%' }}
              className="absolute -top-0.5 bottom-0 w-0.5 bg-foreground"
            />
            <input
              className="absolute inset-0 size-full cursor-ew-resize appearance-none opacity-0"
              type="range"
              min={0}
              step={15}
              max={(end - start) / 1000 - 15}
              value={(d.now - start) / 1000}
              aria-label="Czas lokalny"
              aria-valuetext={time(d.now, true)}
              onChange={(e) => d.seek(start + e.target.valueAsNumber * 1000)}
            />
          </div>
          <div className="flex justify-between pt-0.5 text-[10px] text-muted-foreground">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className={i % 4 ? 'max-sm:hidden' : ''}>
                {i === 8 ? '24:00' : time(start + (i * (end - start)) / 8)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="between h-7 border-t px-3 text-muted-foreground max-sm:px-2">
        <span>
          {date(start)}{' '}
          <span className="max-[365px]:hidden">
            · {d.mode === 'device' ? d.phone.id : phones.length + ' urządzeń'}
          </span>
        </span>
        <div key={d.mode} className="reveal flex w-80 justify-center gap-5 max-[760px]:hidden">
          {legends[d.mode].map(([label, style]) => (
            <span key={label} className="flex items-center gap-2">
              <span className={style} />
              {label}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" aria-label="Pomniejsz" onClick={() => d.zoom(1 / 1.5)}>
            <Minus />
          </Button>
          <span className="w-11 text-center">{Math.round(d.camera.z * 100)}%</span>
          <Button variant="ghost" size="icon-xs" aria-label="Powiększ" onClick={() => d.zoom(1.5)}>
            <Plus />
          </Button>
          <Button variant="ghost" size="xs" title="Pokaż cały obszar" onClick={() => d.moveTo(initial)}>
            <Scan />
            Dopasuj
          </Button>
        </div>
      </div>
    </footer>
  )
}
