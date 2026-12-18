import notice from '../LICENSE-Laytrace?raw'
import { useEffect, useState } from 'react'
import { ChartNoAxesCombined, Grid2x2, Info, Moon, Radar, Route, Search, Smartphone, Sun } from 'lucide-react'
import { Dialog, DialogTrigger, DialogContent } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Row, Stat } from './Details'
import { manifest, day, number, time, date, phones, activity, district } from '../lib/release'
import { parseTruth } from '../lib/selection'
import type { Dashboard } from '../hooks/useDashboard'

function ReleaseDialog({ d }: { d: Dashboard }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(show) => {
        setOpen(show)
        setError(false)
      }}
    >
      <DialogTrigger asChild>
        <Button size="icon-sm" variant="ghost" title="Informacje o wydaniu" aria-label="Informacje o wydaniu">
          <Info />
        </Button>
      </DialogTrigger>
      <DialogContent title="O wydaniu">
        <Stat label="Wydanie">
          {manifest.run_id} / {manifest.release_id}
        </Stat>
        <Stat label="Reguły">{manifest.rules_version}</Stat>
        <Stat label="Pomiary Clean">{number(manifest.clean_rows)}</Stat>
        <Stat label="Historia">
          {manifest.from_local_date} – {day.local_date}
        </Stat>
        <Stat label="Odcięcie">
          {date(day.as_of_ms)} · {time(day.as_of_ms)}
        </Stat>
        <p className="subtle">
          Dane syntetyczne. Oś czasu odtwarza ostatni dzień w czasie Nowego Jorku. Profile i pełne trasy
          obejmują historię do zamknięcia dnia. Prognozy korzystają z danych dostępnych w momencie decyzji.
        </p>
        <p className="subtle">
          Urządzeniominuta oznacza telefon z wiarygodnym pomiarem w danej minucie. Strefa to komórka 250 × 250
          m. Nazwy wskazują orientacyjne położenie. Ślady łączą próbki oddalone o maksymalnie 45 sekund.
        </p>
        <label htmlFor="truth" className="block border-t pt-3">
          Opcjonalne porównanie z truth
        </label>
        <Input
          id="truth"
          type="file"
          accept=".json,application/json"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            e.target.value = ''
            try {
              if (file.size > 1000000) throw Error()
              d.loadTruth(parseTruth(await file.text(), manifest))
              setOpen(false)
            } catch {
              setError(true)
            }
          }}
        />
        {error && (
          <p role="alert" className="text-destructive">
            Nieprawidłowy plik lub inne wydanie.
          </p>
        )}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener"
          className="block text-primary hover:underline"
        >
          {manifest.attribution} · ODbL
        </a>
        <details>
          <summary className="cursor-pointer">Licencje</summary>
          <pre className="mt-2 text-wrap break-all">{notice}</pre>
        </details>
      </DialogContent>
    </Dialog>
  )
}
function SearchDialog({ d }: { d: Dashboard }) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState('')
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        !document.querySelector('[role=dialog]') &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault()
        setQuery('')
        setOpen(true)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  const q = query.trim().toLowerCase()
  const results = open
    ? [
        ...phones.map((p) => ({ name: p.id, detail: 'Urządzenie', select: () => d.selectPhone(p) })),
        ...activity[d.slot].map((r) => ({
          name: district(r.cell_id),
          detail: r.cell_id,
          select: () => d.selectCell(r.cell_id),
        })),
      ]
        .filter((r) => (r.name + ' ' + r.detail).toLowerCase().includes(q))
        .slice(0, 8)
    : []
  function choose(r: (typeof results)[number]) {
    r.select()
    setOpen(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(show) => {
        setQuery('')
        setOpen(show)
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          aria-label="Szukaj telefonu lub strefy"
          size="sm"
          className="size-8 border-transparent bg-transparent text-muted-foreground max-lg:px-0 lg:w-[clamp(170px,19vw,284px)] lg:justify-start lg:border-control-border lg:pl-2 dark:max-lg:border-transparent dark:max-lg:bg-transparent dark:lg:border-control-border"
        >
          <Search />
          <span className="hidden lg:inline">Szukaj telefonu lub strefy…</span>
        </Button>
      </DialogTrigger>
      <DialogContent title="Szukaj telefonu lub aktywnej strefy">
        <Input
          value={query}
          aria-label="Wyszukaj"
          placeholder="p017, Chelsea…"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results.length) choose(results[0])
          }}
        />
        <div>
          {results.map((r) => (
            <Row key={r.name + r.detail} title={r.name} value={r.detail} onClick={() => choose(r)} />
          ))}
          {!results.length && <p className="subtle">Brak wyników w tej godzinie.</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const modes = [
  ['traces', 'Ślady', Route],
  ['density', 'Gęstość', Grid2x2],
  ['device', 'Urządzenia', Smartphone],
  ['forecast', 'Prognozy', ChartNoAxesCombined],
] as const
export function Toolbar({ d }: { d: Dashboard }) {
  const theme = d.dark ? 'Jasny motyw' : 'Ciemny motyw'
  return (
    <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-x-1 border-b bg-card px-3 max-[720px]:grid-cols-[1fr_auto]">
      <div className="flex h-12 items-center gap-3 max-[720px]:h-10">
        <div className="flex items-center gap-1 font-semibold tracking-tight">
          <Radar size={19} />
          sentinel
        </div>
        <span className="border-l pl-3 text-muted-foreground max-[430px]:hidden">Manhattan</span>
        <span className="hidden items-center gap-1.5 text-muted-foreground min-[1150px]:flex">
          <span className="size-1.5 rounded-full bg-primary" />
          Dane syntetyczne
        </span>
      </div>
      <nav
        aria-label="Widok"
        className="flex gap-0.5 max-[720px]:col-span-2 max-[720px]:row-start-2 max-[720px]:justify-evenly max-[720px]:pb-1.5"
      >
        {modes.map(([mode, label, Icon]) => (
          <Button
            key={mode}
            size="sm"
            variant="ghost"
            aria-pressed={mode === d.mode}
            onClick={() => d.changeMode(mode)}
            className="h-7 rounded-sm text-xs aria-pressed:bg-secondary hover:aria-pressed:bg-secondary max-sm:px-1.5 dark:hover:aria-pressed:bg-secondary"
          >
            <Icon className="size-3.5 max-sm:hidden" />
            {label}
          </Button>
        ))}
      </nav>
      <div className="flex items-center justify-end gap-1">
        <SearchDialog d={d} />
        <ReleaseDialog d={d} />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={theme}
          title={theme}
          onClick={() => d.setDark(!d.dark)}
        >
          {d.dark ? <Sun /> : <Moon />}
        </Button>
      </div>
    </header>
  )
}
