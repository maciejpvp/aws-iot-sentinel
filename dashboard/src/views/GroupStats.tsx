import { ArrowLeftRight, MapPin, Route, House, Clock3 } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import { Combobox } from '../components/ui/Combobox'
import { TimeBars, hourLabel } from '../components/TimeBars'
import { activityShare, areaStats, type Routines } from '../lib/groupStats'
import { hour, hours, number, workspace } from '../lib/release'
import { Card } from './ActivityView'
import { activityByHour } from '../lib/windows'
import { Weekly, localHour } from './Explore'

type Reading = number | null
type Metric = [label: string, read: (r: Routines, i: number) => Reading, unit?: string]
const clock = (value: number) =>
  String(Math.floor(Math.round(value) / 60) % 24).padStart(2, '0') +
  ':' +
  String(Math.round(value) % 60).padStart(2, '0')
function display(value: Reading, unit: string) {
  if (value == null) return '—'
  return unit === 'clock' ? clock(value) : number(value, 2) + (unit ? ' ' + unit : '')
}
const week = ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Ndz']

export function GroupStats({ d, topic }: { d: Dashboard; topic: string }) {
  const g = d.groups
  const pair = !!g.pair
  const profiles = g.reports?.map((report) => report.Overview?.Routines) ?? []
  const names = g.pair ?? [g.active!]
  const places = workspace.regions.map((r) => r.Name)
  const visible = (id: string) =>
    topic === 'all' || topic === id || (topic === 'places' && ['area', 'stops'].includes(id))
  if (!profiles.length || profiles.some((p) => !p))
    return (
      <p role="status" className="card">
        {workspace.group_overview
          ? 'Za mało danych dla tego wyboru. Sprawdź pełne tygodnie lub szersze warunki grupy.'
          : 'Uruchom aktualną wersję API, aby uzyskać statystyki grup.'}
      </p>
    )
  const rows = profiles as Routines[]
  const suggestions = places.filter((p) => rows.every((r) => r.Areas[p]))
  const district = d.query.get('district')
  const area =
    district && places.includes(district)
      ? district
      : suggestions.includes('Central Park')
        ? 'Central Park'
        : (suggestions[0] ?? 'Central Park')
  function chart(metrics: Metric[]) {
    return (
      <div className="compare-rows">
        {metrics.map(([label, read, unit = '']) => {
          const values = rows.map(read)
          const peak =
            unit === 'clock' ? 1440 : unit === '%' ? 100 : Math.max(0, ...values.map((v) => v ?? 0)) || 1
          return (
            <div className="compare-row" key={label}>
              <span>{label}</span>
              {values.map((v, i) => (
                <div key={i}>
                  <strong>{display(v, unit)}</strong>
                  {(pair || unit === 'clock' || unit === '%') && (
                    <div className="compare-line">
                      {v != null && <i style={{ width: (100 * v) / peak + '%' }} />}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    )
  }
  const series = d.comparison ? [d.series, d.comparison] : [d.series]
  function split(key: 'Departures' | 'ByDay' | 'Movement') {
    const values =
      key === 'Movement'
        ? series.map((samples) =>
            activityByHour(samples, (t) => localHour[(t - hours[0]) / hour]).map(({ moving, total }) =>
              total ? (100 * moving) / total : null,
            ),
          )
        : rows.map((r) => r[key])
    const peak = Math.max(0, ...values.flat().map((v) => v ?? 0))
    return (
      <div className={pair ? 'duo' : ''}>
        {values.map((bars, i) => (
          <div key={i} className="group-bars">
            {pair && <b>{names[i].name}</b>}
            <TimeBars
              name={names[i].name + (key === 'ByDay' ? ' · dni' : ' · godziny')}
              scale={peak}
              bars={bars.map((v, j) => ({
                value: v ?? 0,
                label: key === 'ByDay' ? week[j] : hourLabel(j),
                tick: key === 'ByDay' ? week[j] : j % 3 ? '' : String(j),
                detail:
                  v == null
                    ? 'Brak danych lub wynik ukryty'
                    : key === 'Movement'
                      ? number(v, 2) + '% w ruchu'
                      : number(v, 2) + ' przejazdów na osobę',
              }))}
            />
          </div>
        ))}
      </div>
    )
  }
  const exits = rows.map((r) => r.Exit)
  const rates = rows.map((r) => areaStats(r, area)?.frequency ?? null)
  function verdict(values: Reading[], home: boolean) {
    if (!pair || values[0] == null || values[1] == null) return null
    const diff = home ? Math.round(values[0]) - Math.round(values[1]) : +(values[0] - values[1]).toFixed(2)
    if (!diff) return <p className="group-answer">Ten sam wynik w obu grupach.</p>
    const winner = (home ? diff < 0 : diff > 0) ? 0 : 1
    return (
      <p className="group-answer">
        <b style={{ color: winner ? 'var(--geo)' : 'var(--mobility)' }}>{names[winner].name}</b>{' '}
        {home
          ? '· średnio o ' + Math.abs(diff) + ' min wcześniej'
          : '· o ' + number(Math.abs(diff), 2) + ' więcej postojów na 100 osób'}
      </p>
    )
  }
  return (
    <div className={'stack comparisons' + (pair ? ' pair' : '')}>
      {pair && (
        <div className="compare-head">
          <span>Wybrany okres</span>
          {rows.map((r, i) => (
            <strong key={i}>
              {i ? 'B' : 'A'} · {names[i].name}
              <small>{number(r.Size)} osób</small>
            </strong>
          ))}
        </div>
      )}
      {visible('home') && (
        <Card
          title="Dom i rytm dnia"
          icon={House}
          help="Hipoteza domu musi mieć status stabilny. Dla każdej osoby liczymy średnią godzinę pierwszego wyjazdu z decyzją o wyjściu i ostatniego powrotu w dniu lokalnym. Następnie uśredniamy wyniki osób z obserwacjami."
        >
          {verdict(exits, true)}
          {chart([
            ['Pierwszy wyjazd', (r) => r.Exit, 'clock'],
            ['Poniedziałek – piątek', (r) => r.WeekdayExit, 'clock'],
            ['Weekend', (r) => r.WeekendExit, 'clock'],
            ['Ostatni powrót', (r) => r.Return, 'clock'],
          ])}
        </Card>
      )}
      {visible('area') && (
        <Card
          title="Postoje w rejonie"
          icon={MapPin}
          help="Mapa liczy osoby z pomiarem w rejonie, również w ruchu. Postoje to zakończone wizyty z początkiem w zakresie, przypisane do rejonu środka postoju. Rejon to przybliżony obszar. Obecność w rejonie nie potwierdza wejścia do parku. Czas obejmuje część wizyty w zakresie."
          action={
            <Combobox
              aria-label="Rejon postojów"
              value={area}
              options={places.map((value) => ({
                value,
                label: value + (rows.every((r) => r.Areas[value]) ? '' : ' · brak pełnych danych'),
              }))}
              onValueChange={(district) => d.update({ district })}
            />
          }
        >
          {verdict(rates, false)}
          {chart([
            ['Obecność na mapie', (_, i) => g.reports![i].Overview!.Regions[area] ?? null, 'os.'],
            ['Postoje na 100 osób', (r) => areaStats(r, area)?.frequency ?? null],
            ['Łączna liczba postojów', (r) => r.Areas[area]?.Visits ?? null],
            ['Osoby z postojem', (r) => areaStats(r, area)?.reach ?? null, '%'],
            ['Średni czas postoju', (r) => areaStats(r, area)?.minutes ?? null, 'min'],
          ])}
          {rates.some((v) => v === null) && (
            <p className="subtle mt-3">
              Brak danych lub wynik ukryty w rejonie {area}.{' '}
              {suggestions.slice(0, 3).map((p) => (
                <button key={p} className="jump mr-3" onClick={() => d.update({ district: p })}>
                  {p}
                </button>
              ))}
            </p>
          )}
        </Card>
      )}
      {visible('trips') && (
        <>
          <Card
            title="Przejazdy"
            icon={Route}
            help="Liczba przejazdów i różnych kierunków na osobę w zakresie. Powtarzalny kierunek wymaga wyjazdów w co najmniej dwóch dniach. Czas i dystans to średnie z indywidualnych średnich osób z przejazdami."
          >
            {chart([
              ['Przejazdy na osobę', (r) => r.Trips],
              ['Średni czas jazdy', (r) => r.TripMinutes, 'min'],
              ['Średni dystans', (r) => r.Kilometres, 'km'],
              ['Powtarzalne kierunki na osobę', (r) => r.Routes],
            ])}
          </Card>
          <Card
            title="Godziny wyjazdów"
            icon={Clock3}
            help="Przejazdy na osobę według godziny rozpoczęcia w Nowym Jorku. Obie grupy używają tej samej skali."
          >
            {split('Departures')}
          </Card>
          <Card
            title="Wyjazdy według dnia tygodnia"
            help="Suma wyjazdów w poszczególne dni tygodnia na osobę w wybranym okresie."
          >
            {split('ByDay')}
          </Card>
        </>
      )}
      {visible('stops') && (
        <Card
          title="Postoje i miejsca"
          icon={MapPin}
          help="Zakończone wizyty przecinające zakres, z czasem przyciętym do granic zakresu. Liczba miejsc dotyczy różnych miejsc jednej osoby."
        >
          {chart([
            ['Postoje na osobę', (r) => r.Visits],
            ['Miejsca na osobę', (r) => r.Places],
            ['Średnia długość postoju', (r) => r.Minutes, 'min'],
          ])}
        </Card>
      )}
      {visible('motion') && (
        <>
          <Card
            title="Przemieszczenia w grupie"
            icon={ArrowLeftRight}
            help="Odsetek sklasyfikowanych osobogodzin z przemieszczeniem netto co najmniej 100 m. W porównaniu uwzględniamy godziny widoczne w obu grupach."
          >
            {chart([['Ruch netto ≥ 100 m', (_, i) => activityShare(series[i]), '%']])}
            {split('Movement')}
          </Card>
          {pair && (
            <div className="duo">
              {series.map((samples, i) => (
                <Weekly
                  key={i}
                  restricted
                  title={names[i].name}
                  series={samples}
                  lo={d.lo}
                  slot={d.slot}
                  seek={d.seek}
                  color={i ? 'var(--geo)' : 'var(--mobility)'}
                />
              ))}
            </div>
          )}
        </>
      )}
      {visible('forecast') && (
        <Card
          title="Prognoza ruchu"
          help="Prognoza liczby osób w ruchu dla godziny na osi czasu korzysta z co najmniej 7 z poprzednich 28 dni. Średni błąd bezwzględny obejmuje wszystkie godziny z prognozą w danej grupie."
        >
          {chart([
            [
              'Prognoza dla wybranej godziny',
              (_, i) => {
                const sample = series[i][d.slot - d.lo]
                return sample?.Classified > 0 ? sample.Forecast : null
              },
              'os.',
            ],
            ['Średni błąd bezwzględny', (_, i) => g.reports![i].Overview!.MAE, 'os.'],
            ['Godziny z prognozą', (_, i) => g.reports![i].Overview!.Cases],
          ])}
        </Card>
      )}
      <p className="subtle">
        Czas lokalny · Nowy Jork. Jeden telefon na osobę. Kreska oznacza brak danych lub wynik poniżej progu{' '}
        {workspace.minimum} osób.
      </p>
    </div>
  )
}
