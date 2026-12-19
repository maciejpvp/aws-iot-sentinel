import { Questions } from '../views/PopulationActivity'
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
  SlidersHorizontal,
} from 'lucide-react'
import { groupTabs, type GroupTab, type Dashboard, type View } from '../hooks/useDashboard'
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
type Saved = { filter: Filter; range: [number, number]; view: View; tab?: GroupTab }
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
        ({ filter: f, range: [lo, hi], view, tab }) =>
          Object.hasOwn(views, view) &&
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
  const current: Saved = { filter: f, range: [d.lo, d.hi], view: d.view, tab: d.tab }
  const fields = (Object.keys(f) as (keyof Filter)[]).filter((k) => f[k])
  const reset = () => d.focus({}, undefined, undefined, d.view, 'Grupy')
  return (
    <>
      <div className="section">
        <h3>Analiza</h3>
        <nav>
          {(Object.keys(views) as View[]).map((k) => {
            const [name, Icon] = views[k]
            if (!manifest && ['people', 'links', 'flows'].includes(k)) return null
            return (
              <button key={k} aria-current={d.view === k ? 'page' : undefined} onClick={() => d.navigate(k)}>
                <Icon />
                {name}
              </button>
            )
          })}
        </nav>
      </div>
      {d.view === 'groups' && d.groups.semantic ? (
        <Questions d={d} />
      ) : (
        <section className="section">
          <h3 className="between">
            <span className="flex gap-2 items-center">
              <SlidersHorizontal size={14} />
              Filtry
            </span>
            {!!fields.length && (
              <button className="text-primary normal-case tracking-normal" onClick={reset}>
                Wyczyść
              </button>
            )}
          </h3>
          {fields.map((k) => (
            <button
              key={k}
              className="chip between w-full"
              onClick={() => (k === 'device' ? reset() : d.focus({ ...f, [k]: undefined }))}
            >
              {label({ [k]: f[k] })}
              <X size={12} />
            </button>
          ))}
          {(
            [
              ['cohort', 'Grupa', Object.entries(cohorts).map(([id, c]) => [id, c.Name])],
              ['region', 'Rejon', landmarks.map(([r]) => [r, r])],
              [
                'movement',
                'Przemieszczenie netto',
                Object.entries(categories).map(([id, c]) => [id, c.label]),
              ],
            ] as const
          ).map(
            ([k, name, options]) =>
              options.length > 0 && (
                <label className="block subtle" key={k}>
                  {name}
                  <select
                    className="field"
                    value={f[k] ?? ''}
                    onChange={(e) =>
                      d.focus(
                        { ...f, device: undefined, [k]: e.target.value || undefined },
                        undefined,
                        undefined,
                        k === 'cohort' || d.phone ? 'overview' : d.view,
                      )
                    }
                  >
                    <option value="">Wszystkie</option>
                    {options.map(([id, text]) => (
                      <option key={id} value={id}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
              ),
          )}
          {d.groups.context && (
            <button
              className="action"
              onClick={() => {
                d.groups.setPin({ id: 'pin', name: 'Przypięte · ' + label(f), root: d.groups.context! })
                if (!d.groups.semantic) d.groups.setIDs([d.groups.saved[0]?.id, 'pin'])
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
                  d.groups.switchMode(false)
                  d.groups.setIDs(['all', 'pin'])
                  d.focus(d.phone ? {} : f, undefined, undefined, 'groups', 'Porównanie')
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
          <button aria-label="Zapisz widok" onClick={() => save([...saved, current])}>
            <Plus size={16} />
          </button>
        </h3>
        {!saved.length && (
          <button className="action" onClick={() => save([current])}>
            <Bookmark size={14} />
            Zapisz bieżący widok
          </button>
        )}
        {saved.map(({ view, filter, range, tab }, i) => (
          <div className="between saved" key={i}>
            <Row
              title={views[view][0] + (tab && tab !== 'Grupy' ? ' · ' + tab : '')}
              sub={
                label(filter) +
                ' · ' +
                date(hours[range[0]]).slice(0, -5) +
                ' – ' +
                date(hours[range[1]]).slice(0, -5)
              }
              onClick={() =>
                filter.device
                  ? d.selectPhone(
                      phones.find((p) => p.id === filter.device)!,
                      true,
                      range,
                      view,
                    )
                  : d.focus(filter, undefined, range, view, tab ?? 'Grupy')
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
