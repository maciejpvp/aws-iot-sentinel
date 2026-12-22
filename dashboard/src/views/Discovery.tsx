import { Link } from 'react-router'
import { Network, ArrowRightLeft } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import { date, time, number, phones, workspace, hour, hours } from '../lib/release'
import { overlap, type Community } from '../lib/discovery'
import { personPath } from '../lib/navigation'
import { Card } from './ActivityView'
import { Row, Stat } from '../components/Details'
import { Button } from '../components/ui/button'

type Props = { d: Dashboard }
const title = (g: Community) => 'Współobecność · ' + g.group_id.slice(1, 7).toUpperCase()
const name = (id: string) => {
  const o = phones.find((p) => p.owner.id === id)?.owner
  return o ? o.firstName + ' ' + o.lastName : id
}
const config = workspace.discovery
const plurals = new Intl.PluralRules('pl-PL')
const countPairs = (n: number) => n + ' ' + (n === 1 ? 'para' : plurals.select(n) === 'few' ? 'pary' : 'par')
const reset = {
  episode: undefined,
  week: undefined,
  release: undefined,
  discovery_id: undefined,
  compare_group: undefined,
  selected: undefined,
  inspect: undefined,
}
const list = '/groups/discovered/list'
function link(d: Dashboard, g: Community, week = d.discovery.week?.Start) {
  const query = new URLSearchParams({
    week: week!,
    release: config!.release,
    from: String(hours[d.lo]),
    until: String(hours[d.hi] + hour),
  })
  return '/groups/discovered/stats/' + g.group_id + '?' + query
}

export function DiscoveryScope({ d }: Props) {
  if (!config || d.discovery.missing || d.discovery.discovered || d.view === 'groups') return null
  const { week, group, catalog, pin } = d.discovery
  if (d.view === 'forecast')
    return pin ? <span className="subtle">Prognoza całej populacji · filtr grupy wstrzymany</span> : null
  if (d.phone)
    return group ? (
      <Link className="jump" to={link(d, group)}>
        Wróć do grupy · {title(group)}
      </Link>
    ) : null
  if (!week || !catalog)
    return (
      <Link className="jump" to={list}>
        Wybierz tydzień grup
      </Link>
    )
  return (
    <>
      <select
        className="scope max-w-56"
        aria-label="Odkryta grupa"
        value={group?.group_id ?? ''}
        onChange={(e) =>
          d.update(
            e.target.value
              ? {
                  episode: undefined,
                  discovery_id: e.target.value,
                  week: week.Start,
                  release: config.release,
                  selected: undefined,
                }
              : reset,
          )
        }
      >
        <option value="">Odkryte · wszystkie osoby</option>
        {catalog.Groups.map((g) => (
          <option key={g.group_id} value={g.group_id}>
            {title(g)}
          </option>
        ))}
      </select>
      {d.discovery.episode && (
        <button className="chip" onClick={() => d.update({ episode: undefined })}>
          Para GPS · {d.discovery.episode.phone_a} + {d.discovery.episode.phone_b} · Pokaż całą grupę
        </button>
      )}
      {group && (
        <Link className="jump" to={link(d, group)}>
          Skład z {date(week.From)} · {group.members.length} os.
        </Link>
      )}
    </>
  )
}

export function DiscoveryUnavailable({ d }: Props) {
  return (
    <section role="status" className="card stack">
      <p>
        {d.discovery.stale
          ? 'Link dotyczy innego wydania.'
          : 'Grupa lub tydzień są niedostępne w tym wydaniu.'}
      </p>
      <Link className="jump" to={config ? list : '/groups'}>
        Wróć do katalogu
      </Link>
    </section>
  )
}

export function Tags({ d }: Props) {
  const { detail, week } = d.discovery
  if (!config) return null
  if (!detail || !week)
    return (
      <Link className="jump" to={list}>
        Brak pełnego tygodnia w wybranym okresie · wybierz tydzień
      </Link>
    )
  return (
    <section className="card stack">
      <h3>
        Odkryte grupy · {date(week.From)} – {date(week.Until - 1)}
      </h3>
      <div className="flex flex-wrap gap-2">
        {detail.Groups.map((g) => (
          <Link className="chip" key={g.group_id} to={link(d, g)}>
            <Network size={14} />
            {title(g)}
          </Link>
        ))}
        {!detail.Groups.length && (
          <span className="subtle">Brak potwierdzonego członkostwa w tym tygodniu.</span>
        )}
      </div>
      <History d={d} />
    </section>
  )
}

function History({ d }: Props) {
  const { detail, group } = d.discovery
  if (!detail) return null
  return (
    <details>
      <summary className="cursor-pointer">Historia członkostwa</summary>
      {detail.History.map((h, i) => {
        const previous = detail.History[i - 1]?.Groups ?? []
        const gap = h.Uncertain?.some(
          (id) => id === group?.group_id || previous.some((g) => g.group_id === id),
        )
        return (
          <div key={h.Start} className="between border-b py-2 flex-wrap">
            <span>{h.Start}</span>
            {h.Groups.map((g) => {
              const old = previous.find((p) => p.group_id === g.group_id)
              const split = g.predecessors?.some(
                (id) => h.Groups.filter((item) => item.predecessors?.includes(id)).length > 1,
              )
              const added = g.members.filter((id) => !old?.members.includes(id))
              const left = old?.members.filter((id) => !g.members.includes(id)) ?? []
              return (
                <Link key={g.group_id} className="jump" to={link(d, g, h.Start)}>
                  {title(g)} · {g.members.length} os.
                  {split
                    ? ' · podział'
                    : old && !gap
                      ? ' (+' + added.length + ' / −' + left.length + ')'
                      : (g.predecessors?.length ?? 0) > 1
                        ? ' · połączenie'
                        : g.predecessors?.length && !old
                          ? ' · zmiana składu'
                          : ''}
                </Link>
              )
            })}
            {gap ? (
              <span className="subtle">Niepełne pokrycie GPS</span>
            ) : (
              !h.Groups.length && <span className="subtle">Brak potwierdzenia</span>
            )}
          </div>
        )
      })}
    </details>
  )
}

export function Connections({ d }: Props) {
  const { detail, group, week } = d.discovery
  if (!detail || !group || !week) return null
  return (
    <Card
      title="Dowody współobecności"
      help="Każdą wspólną minutę liczymy raz. Epizody w tłumie są odrzucane. Współobecność nie dowodzi znajomości."
    >
      {group.edge_ids.map((i) => {
        const e = detail.Connections[i]
        return (
          <details key={i} className="py-2 border-b">
            <summary className="cursor-pointer">
              {name(e.A)} i {name(e.B)} · {e.Days} dni · {e.Minutes} min
            </summary>
            <p className="subtle">
              Wspólne pokrycie {number(e.Observed)} min · ruch {e.Moving} · postój {e.Stationary} · wykluczono{' '}
              {e.Excluded} min
            </p>
            {e.Episodes.map((id) => {
              const ep = detail.Proof[id]
              const at = Math.max(ep.start_ms, week.From)
              return (
                <Row
                  key={id}
                  title={date(at) + ' · ' + time(at) + ' – ' + time(Math.min(week.Until, ep.end_ms))}
                  sub={ep.phone_a + ' i ' + ep.phone_b + ' · ' + (ep.kind === 'moving' ? 'ruch' : 'postój')}
                  value="Na mapie"
                  onClick={() =>
                    d.update(
                      {
                        discovery_id: group.group_id,
                        week: week.Start,
                        release: config!.release,
                        from: week.From,
                        until: week.Until,
                        episode: id,
                        time: at,
                        device: undefined,
                        region: undefined,
                        cell: undefined,
                        movement: undefined,
                        place: undefined,
                        origin: undefined,
                        cohort: undefined,
                        selected: undefined,
                        inspect: undefined,
                      },
                      '/map/gps',
                    )
                  }
                />
              )
            })}
          </details>
        )
      })}
    </Card>
  )
}

export function Discovered({ d }: Props) {
  const { catalog, group, week, other, primary, secondary } = d.discovery
  if (!config) return <DiscoveryUnavailable d={d} />
  const shared = group && other ? overlap(group.members, other.members, workspace.minimum) : undefined
  return (
    <>
      <div className="between flex-wrap gap-2">
        <div className="segments">
          <button aria-pressed onClick={() => d.update({ compare_group: undefined }, list)}>
            Odkryte
          </button>
          <button onClick={() => d.update(reset, '/groups/population/list')}>Populacja</button>
          <button onClick={() => d.update(reset, '/groups/devices/list')}>Urządzenia</button>
        </div>
        <label>
          Skład z tygodnia{' '}
          <select
            className="scope"
            value={week?.Start ?? ''}
            onChange={(e) => d.update({ ...reset, week: e.target.value, release: config.release }, list)}
          >
            {!week && (
              <option value="" disabled>
                Wybierz tydzień
              </option>
            )}
            {config.weeks.map((w) => (
              <option key={w.Start} value={w.Start}>
                {date(w.From)} – {date(w.Until - 1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="subtle">
        Powtarzalna współobecność w symulacji. Skład pochodzi z wybranego tygodnia. Zakres analizy zmienia
        statystyki. Bliskość nie potwierdza znajomości.
      </p>
      {!week || !catalog ? (
        <p role="status">Brak pełnego tygodnia do końca zakresu.</p>
      ) : !group ? (
        <Card
          title={'Odkryte grupy · ' + catalog.Groups.length}
          icon={Network}
          help="Trójkąty powtarzalnej współobecności połączone wspólną parą. Jedna osoba może należeć do kilku grup."
        >
          {catalog.Groups.map((g) => (
            <Row
              key={g.group_id}
              title={title(g)}
              sub={
                countPairs(g.edge_ids.length) +
                ' · ' +
                (g.predecessors?.length ? 'kontynuacja lub zmiana' : 'pierwsza obserwacja')
              }
              value={g.members.length + ' os.'}
              onClick={() => d.restoreURL(link(d, g))}
            />
          ))}
          {!catalog.Groups.length && <p>W tym tygodniu nie wykryto grup.</p>}
          {!!catalog.Uncertain?.length && (
            <p>Niepełne pokrycie GPS dla poprzednich grup. Zmiana składu jest niepewna.</p>
          )}
        </Card>
      ) : (
        <>
          <div className="between flex-wrap gap-2">
            <h2 className="text-base">
              {title(group)} · {group.members.length} os.
            </h2>
            <Button
              onClick={() =>
                d.update(
                  {
                    discovery_id: group.group_id,
                    week: week.Start,
                    release: config.release,
                    compare_group: undefined,
                  },
                  '/',
                )
              }
            >
              Filtruj dashboard
            </Button>
          </div>
          <div className="duo">
            <Card
              title="Członkowie"
              help="Lista unikalnych właścicieli. Telefony tej samej osoby liczymy wspólnie."
            >
              {group.members.map((id) => {
                const device = phones.find((p) => p.owner.id === id)!
                const count = group.edge_ids.filter((i) => {
                  const e = d.discovery.detail!.Connections[i]
                  return e.A === id || e.B === id
                }).length
                return (
                  <Row
                    key={id}
                    title={name(id)}
                    sub={id}
                    value={'Pary · ' + count}
                    onClick={() =>
                      d.update(
                        {
                          week: week.Start,
                          release: config.release,
                          discovery_id: group.group_id,
                          device: device.id,
                          cohort: undefined,
                          compare_group: undefined,
                        },
                        '/people/' + personPath(device) + '/summary',
                      )
                    }
                  />
                )
              })}
              <History d={d} />
            </Card>
            <Card
              title="Porównanie"
              help="Statystyki dotyczą wybranego okresu. Stosujemy minimum liczebności oraz ochronę małych różnic."
            >
              {catalog.Groups.length < 2 ? (
                <p>Brak drugiej grupy w tym tygodniu.</p>
              ) : (
                <select
                  aria-label="Porównaj z grupą"
                  className="scope"
                  value={other?.group_id ?? ''}
                  onChange={(e) => d.update({ compare_group: e.target.value || undefined })}
                >
                  <option value="">Wybierz grupę B</option>
                  {catalog.Groups.filter((g) => g !== group).map((g) => (
                    <option key={g.group_id} value={g.group_id}>
                      {title(g)}
                    </option>
                  ))}
                </select>
              )}
              {other && (
                <>
                  <Stat label="Osoby A / B">
                    {group.members.length} / {other.members.length}
                  </Stat>
                  <Stat label="Część wspólna">{shared ?? 'Ukryta'}</Stat>
                  <Button
                    variant="outline"
                    onClick={() =>
                      d.update(
                        { compare_group: group.group_id },
                        '/groups/discovered/stats/' + other.group_id,
                      )
                    }
                  >
                    <ArrowRightLeft />
                    Zamień strony
                  </Button>
                </>
              )}
              {!primary?.Routines || (other && (shared === undefined || !secondary?.Routines)) ? (
                <p className="subtle">
                  Miary ukryte przy małej liczebności lub małym dopełnieniu. Minimum {workspace.minimum} osób.
                </p>
              ) : (
                (['Visits', 'Trips'] as const).map((key) => {
                  const a = primary.Routines?.[key],
                    b = secondary?.Routines?.[key]
                  return (
                    <Stat key={key} label={(key === 'Trips' ? 'Przejazdy' : 'Wizyty') + ' na 100 osób'}>
                      {a == null ? '—' : number(100 * a, 1)}
                      {other &&
                        (a == null || b == null
                          ? ' / —'
                          : ' / ' + number(100 * b, 1) + ' · Δ ' + number(100 * (a - b), 1))}
                    </Stat>
                  )
                })
              )}
            </Card>
          </div>
          <Connections d={d} />
        </>
      )}
    </>
  )
}
