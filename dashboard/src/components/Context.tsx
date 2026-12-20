import { Link } from 'react-router'
import { availableViews, type View } from '../routes'
import { Combobox } from '../components/ui/Combobox'
import { RangePicker } from './Timeline'
import { period, workspace } from '../lib/release'
import { layers, type Layer } from '../lib/spatial'
import { useState } from 'react'
import {
  LayoutDashboard,
  Users,
  UserRound,
  MapPin,
  Map,
  GitFork,
  Network,
  ChartSpline,
  Bookmark,
  Plus,
  Pin,
  X,
  RotateCcw,
} from 'lucide-react'
import { groupTabs, type GroupTab, type Dashboard } from '../hooks/useDashboard'
import {
  categories,
  cohorts,
  landmarks,
  manifest,
  phones,
  hours,
  places,
  date,
  type Filter,
} from '../lib/release'
import { label } from './Relations'
import { Row } from './Details'
export const views = {
  overview: ['Przegląd populacji', LayoutDashboard],
  groups: ['Grupy', Users],
  people: ['Profile osób', UserRound],
  places: ['Lokalizacje', MapPin],
  flows: ['Przepływy', GitFork],
  links: ['Powiązania', Network],
  map: ['Mapa', Map],
  forecast: ['Prognozy', ChartSpline],
} as const
type Saved = {
  url?: string
  filter: Filter
  range: [number, number]
  view: View
  tab?: GroupTab
  layer?: Layer
  section?: string
}
export function Context({ d }: { d: Dashboard }) {
  const key = [
    'sentinel.views',
    manifest?.run_id,
    manifest?.release_id,
    hours[0],
    hours.at(-1),
    manifest?.input_sha256,
  ].join('.')
  const [saved, setSaved] = useState<Saved[]>(() => {
    try {
      const values: Saved[] = JSON.parse(sessionStorage.getItem(key) ?? '[]')
      return values.filter(
        ({ filter: f, range: [lo, hi], view, tab, layer, section }) =>
          (section === undefined || typeof section === 'string') &&
          (!layer || Object.hasOwn(layers, layer)) &&
          (!f.region || landmarks.some(([r]) => r === f.region)) &&
          availableViews(!!manifest).includes(view) &&
          (!tab || groupTabs.includes(tab)) &&
          hours[lo] &&
          hours[hi] &&
          lo <= hi &&
          (!f.device || phones.some((p) => p.id === f.device)) &&
          (!f.place || Object.hasOwn(places, f.place)) &&
          (!f.movement || Object.hasOwn(categories, f.movement)) &&
          (!f.cohort || Object.hasOwn(cohorts, f.cohort)) &&
          (!f.cells || Array.isArray(f.cells)),
      )
    } catch {
      return []
    }
  })
  const [failed, setFailed] = useState(false)
  function save(next: Saved[]) {
    setSaved(next)
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
    } catch {
      setFailed(true)
    }
  }
  const f = d.filter
  const current: Saved = {
    url: d.currentURL,
    filter: f,
    range: [d.lo, d.hi],
    view: d.view,
    tab: d.tab,
    layer: d.layer,
    section: d.section,
  }
  return (
    <>
      <div className="section">
        <h3>Analiza</h3>
        <nav>
          {availableViews(!!manifest).map((k) => {
            const [name, Icon] = views[k]
            return (
              <Link
                key={k}
                to={d.href(k)}
                aria-current={d.view === k ? 'page' : undefined}
                title={name}
                aria-label={name}
                onClick={(event) => {
                  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  d.navigate(k)
                }}
              >
                <Icon />
                <span>{name}</span>
              </Link>
            )
          })}
        </nav>
      </div>
      <button className="action border-none" onClick={d.reset}>
        <RotateCcw size={15} />
        Widok początkowy
      </button>
      {(d.groups.context || d.groups.pin) && (
        <section className="section">
          {d.groups.context && (
            <button
              className="action"
              onClick={() => {
                d.groups.setPin({ id: 'pin', name: 'Przypięte · ' + label(f), root: d.groups.context! })
                if (!d.groups.semantic)
                  d.update({ a: d.groups.saved[0]?.id, b: 'pin', left: undefined, right: undefined })
              }}
            >
              <Pin size={14} /> Przypnij do porównania
            </button>
          )}
          {d.groups.pin && (
            <div className="between">
              <button
                className="jump"
                onClick={() => {
                  d.focus(d.phone ? {} : f, undefined, undefined, 'groups', 'Porównanie')
                  d.update(
                    { a: 'all', b: 'pin', left: undefined, right: undefined },
                    d.groups.path('Porównanie', undefined, false),
                  )
                  d.setExpanded(true)
                }}
              >
                {d.groups.pin.name}
              </button>
              <button aria-label="Odepnij grupę" onClick={() => d.groups.setPin(undefined)}>
                <X size={14} />
              </button>
            </div>
          )}
        </section>
      )}
      <section className="section">
        <h3 className="between">
          Zapisane widoki
          <button
            aria-label="Zapisz widok"
            disabled={!!f.device}
            title={f.device ? 'Zamknij profil przed zapisaniem widoku' : undefined}
            onClick={() => save([...saved, current])}
          >
            <Plus size={16} />
          </button>
        </h3>
        {f.device ? (
          <p className="subtle">Zamknij profil, aby zapisać widok bez identyfikatora.</p>
        ) : (
          !saved.length && (
            <button className="action" onClick={() => save([current])}>
              <Bookmark size={14} />
              Zapisz bieżący widok
            </button>
          )
        )}
        {saved.map(({ view, filter, range, tab, layer, section, url }, i) => (
          <div className="between saved" key={i}>
            <Row
              title={
                views[view][0] +
                (layer && layer !== 'regions' ? ' · ' + layers[layer] : '') +
                (tab && tab !== 'Grupy' ? ' · ' + tab : '') +
                (section ? ' · ' + section : '')
              }
              sub={
                label(filter) +
                ' · ' +
                date(hours[range[0]]).slice(0, -5) +
                ' – ' +
                date(hours[range[1]]).slice(0, -5)
              }
              onClick={() =>
                typeof url === 'string'
                  ? d.restoreURL(url)
                  : filter.device
                    ? d.selectPhone(
                        phones.find((p) => p.id === filter.device)!,
                        true,
                        range,
                        view,
                      )
                    : d.focus(filter, undefined, range, view, tab ?? 'Grupy', {
                        layer: layer ?? 'regions',
                        subsection: section ?? '',
                      })
              }
            />
            <button aria-label="Usuń widok" onClick={() => save(saved.filter((_, j) => j !== i))}>
              <X size={13} />
            </button>
          </div>
        ))}
        {failed && <p role="alert">Widoki dostępne do odświeżenia.</p>}
      </section>
    </>
  )
}

export function Scope({ d }: { d: Dashboard }) {
  const f = d.filter
  const group = d.view === 'groups'
  const fields = (Object.keys(f) as (keyof Filter)[]).filter((k) => f[k])
  const periodOnly = d.periodOnly || d.weekly
  return (
    <div className="pagehead">
      <RangePicker d={d} />
      {!group &&
        !d.phone &&
        (
          [
            ['region', 'Rejon', landmarks.map(([r]) => [r, r])],
            ['cohort', 'Populacja', Object.entries(cohorts).map(([id, c]) => [id, c.Name])],
            ['movement', 'Ruch netto', Object.entries(categories).map(([id, c]) => [id, c.label])],
          ] as const
        ).map(
          ([k, name, options]) =>
            options.length > 0 && (
              <Combobox
                key={k}
                className="scope"
                data-active={!!f[k]}
                aria-label={name}
                value={f[k] ?? ''}
                title={f[k] ? label({ [k]: f[k] }) : name}
                onValueChange={(next) => d.applyFilter({ [k]: next || undefined })}
                options={[
                  {
                    value: '',
                    label:
                      k === 'region' ? 'Wszystkie rejony' : k === 'cohort' ? 'Cała populacja' : 'Ruch netto',
                  },
                  ...options.map(([value, label]) => ({ value, label })),
                ]}
              />
            ),
        )}
      {group && (
        <span className="subtle">
          {d.weekly ? 'Pełne tygodnie' : 'Godziny'} · filtry populacji poza raportem
        </span>
      )}
      {fields
        .filter((k) => group || !['region', 'cohort', 'movement'].includes(k))
        .map((k) => (
          <button
            className="chip"
            key={k}
            aria-label={'Usuń filtr · ' + label({ [k]: f[k] })}
            onClick={() => d.focus({ ...f, [k]: undefined })}
          >
            <span className="truncate">{label({ [k]: f[k] })}</span>
            <X size={14} />
          </button>
        ))}
      {fields.length > 0 && (
        <button className="jump" onClick={() => d.focus({})}>
          Wyczyść filtry
        </button>
      )}
      {!periodOnly && (
        <span className="scope-time">
          {date(d.now).slice(0, -5)} · godz. {period(d.slot)} <span>Nowy Jork</span>
        </span>
      )}
      {periodOnly && <span className="scope-time">Cały okres · Nowy Jork</span>}
      {d.restricted && !group && (
        <span className="subtle">
          Tylko agregaty ≥ {workspace.minimum} osób · GPS i skupiska niedostępne. Luki oznaczają brak danych
          lub ukryty wynik.
        </span>
      )}
    </div>
  )
}
