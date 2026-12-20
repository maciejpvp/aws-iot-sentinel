import notice from '../LICENSE-Laytrace?raw'
import { useEffect, useRef, useState } from 'react'
import { PanelRight, Settings2, Moon, PanelLeft, ChevronRight, Search, Sun } from 'lucide-react'
import { Dialog, DialogTrigger, DialogContent } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { views } from './Context'
import { label } from './Relations'
import { Row, Stat } from './Details'
import {
  places,
  cohorts,
  manifest,
  day,
  number,
  time,
  date,
  phones,
  categories,
  overview,
  workspace,
} from '../lib/release'
import { parseTruth } from '../lib/selection'
import type { Dashboard } from '../hooks/useDashboard'

function ReleaseDialog({ d }: { d: Dashboard }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  if (!manifest || !day) return <span>Agregaty ≥ {workspace.minimum}</span>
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
          <Settings2 />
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
          Symulacja · osoba może mieć wiele telefonów. Pole {workspace.side} × {workspace.side} m według ostatniego poprawnego pomiaru godziny.
          Nazwy wskazują najbliższy punkt orientacyjny. Sąsiednie pola tworzą skupisko. Gęstość dotyczy
          zajętych pól.
        </p>
        <p className="subtle">
          Krzywe łączą rejony od początku do końca godziny. Jaśniejszy koniec wskazuje cel. Punkty puste
          oznaczają interpolację do 45 s. Przemieszczenie netto od 100 m. Poniżej 30 min między skrajnymi próbkami klasyfikacja
          jest niepełna.
        </p>
        <p className="subtle">
          Prognoza liczby przemieszczeń ≥100 m to średnia dla tej godziny z poprzednich 28 dni (minimum 7). P10–P90 opisuje rozrzut
          historii. MAE i korelacja Pearsona z poprzednią dobą obejmują wybrany przedział. Sygnał wzrostu przy
          randze ≤5%, bez korekty wielokrotnych porównań.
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
              d.loadTruth(parseTruth(await file.text(), manifest!))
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
        ...Object.entries(categories).map(([k, item]) => ({
          name: item.label,
          detail: 'Przemieszczenie',
          select: () => d.focus({ movement: k }, undefined, undefined, 'overview'),
        })),
        ...Array.from(new Set(overview.Distribution.flatMap((a) => Object.keys(a.Areas)))).map((region) => ({
          name: region,
          detail: 'Rejon',
          select: () => d.focus({ region }, undefined, undefined, 'overview'),
        })),
        ...Object.entries(cohorts).map(([id, c]) => ({
          name: c.Name,
          detail: 'Grupa',
          select: () => d.focus({ cohort: id }, undefined, undefined, 'overview'),
        })),
        ...Object.values(places).map((p) => ({
          name: p.Name,
          detail: p.Kind + ' · ' + p.ID,
          select: () => d.focus({ place: p.ID }, undefined, undefined, 'overview'),
        })),
        ...phones.map((p) => ({
          name: p.id + ' · ' + p.owner.firstName + ' ' + p.owner.lastName,
          detail: 'Osoba · telefon',
          select: () => d.selectPhone(p, !/^p[0-9]/.test(q)),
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
          aria-label="Szukaj w danych"
          size="sm"
          className="size-8 border-transparent bg-transparent text-muted-foreground max-lg:px-0 lg:w-[clamp(240px,27vw,460px)] lg:justify-start lg:border-border lg:pl-2 dark:max-lg:border-transparent dark:max-lg:bg-transparent dark:lg:border-border"
        >
          <Search />
          <span className="hidden lg:inline">Szukaj w danych…</span>
          <kbd className="ml-auto hidden lg:block rounded border px-1 text-[10px]">⌘ K</kbd>
        </Button>
      </DialogTrigger>
      <DialogContent title="Szukaj rejonu, grupy lub postaci">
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
          {!results.length && <p className="subtle">Brak wyników.</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Breadcrumbs({ d }: { d: Dashboard }) {
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    if (nav.current) nav.current.scrollLeft = nav.current.scrollWidth
  }, [d.view, d.filter, d.tab, !!d.review])

  const steps: {name: string; go: () => void}[] = [{ name: views.overview[0], go: () => d.focus({}, undefined, undefined, 'overview') }]
  if (d.view !== 'overview') steps.push({
    name: views[d.view][0],
    go: () => d.focus({ ...d.filter, cohort: undefined, device: undefined }, undefined, undefined, d.view, 'Grupy'),
  })
  if (d.filter.cohort || d.phone) steps.push({
    name: label({ cohort: d.filter.cohort, device: d.phone?.id }),
    go: () => d.setTab('Grupy'),
  })
  if (d.view === 'groups' && d.tab !== 'Grupy') steps.push({ name: d.tab, go: () => {} })
  return (
    <nav
      ref={nav}
      aria-label="Ścieżka nawigacji"
      className="min-w-0 flex-1 overflow-x-auto max-lg:order-last max-lg:basis-full lg:border-l"
    >
      <ol className="flex w-max items-center gap-1 px-2 py-1 text-xs">
        {steps.map(({ name, go }, index) => {
          const current = index === steps.length - 1
          return (
            <li key={index} className="flex items-center gap-1">
              {index > 0 && <ChevronRight size={13} aria-hidden="true" className="text-muted-foreground" />}
              {current && !d.review ? (
                <span aria-current="page" className="px-2 leading-6 font-medium">{name}</span>
              ) : (
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-muted-foreground"
                  onClick={() => current ? d.seek(d.now) : go()}
                >
                  {name}
                </Button>
              )}
            </li>
          )
        })}
        {d.review && (
          <li className="flex items-center gap-3 pr-2 font-medium" aria-current="page">
            <ChevronRight size={13} aria-hidden="true" className="text-muted-foreground" />
            Dowód GPS
          </li>
        )}
      </ol>
    </nav>
  )
}

export function Toolbar({ d }: { d: Dashboard }) {
  const theme = d.dark ? 'Jasny motyw' : 'Ciemny motyw'
  return (
    <header className="between border-b bg-card px-4 shrink-0 h-14 max-lg:h-auto max-lg:flex-wrap max-lg:gap-y-0">
      <div className="flex h-12 items-center gap-2">
        <button className="brand" onClick={() => d.focus({}, undefined, undefined, 'overview')}>
          <svg width="25" height="25" viewBox="7 7 50 50" fill="currentColor" aria-hidden="true">
            <path d="M8 28 17 24 22 10 32 14 42 10 47 24 56 28 52 32H12Z" />
            <path d="M13 37H28L32 40 36 37H51L46 49H37L32 44 27 49H18Z" />
          </svg>
          SENTINEL
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Kontekst i filtry"
          aria-expanded={d.left}
          onClick={() => {
            d.setLeft(!d.left)
            if (innerWidth < 960) d.setPanel(false)
          }}
        >
          <PanelLeft />
        </Button>
      </div>
      <Breadcrumbs d={d} />
      <SearchDialog d={d} />
      <div className="flex items-center gap-1">
        <span className="hidden md:flex items-center gap-2 mr-3 subtle">
          <i className="rounded-full bg-emerald-400" />
          {d.busy ? 'Ładowanie…' : manifest ? 'Symulacja' : 'Agregaty'}
        </span>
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
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Inspektor"
          aria-expanded={d.panel}
          onClick={() => {
            d.setPanel(!d.panel)
            if (innerWidth < 960) d.setLeft(false)
          }}
        >
          <PanelRight />
        </Button>
      </div>
    </header>
  )
}
