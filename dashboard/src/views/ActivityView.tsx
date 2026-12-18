import { ArrowRight, Grid2x2, Route } from 'lucide-react'
import type { Dashboard } from '../hooks/useDashboard'
import {
  city,
  district,
  activity,
  projections,
  population,
  forecasts,
  hours,
  hour,
  meters,
  coords,
  phones,
  number,
  pct,
  period,
} from '../lib/release'
import { Button } from '../components/ui/button'
import { Row, Stat } from '../components/Details'

function Cell({ d, id }: { d: Dashboard; id: string }) {
  const actual = activity[d.slot].find((r) => r.cell_id === id)
  const pred = projections[d.slot].find((r) => r.cell_id === id)
  const [x, y] = meters(city.cells[id])
  const t = hours[d.slot]
  const nearby = phones.filter((p) =>
    p.points.some((q) => {
      if (q.measured_ms < t || q.measured_ms >= t + hour) return false
      const [a, b] = meters(coords(q))
      return Math.abs(a - x) < city.cell_size_m / 2 && Math.abs(b - y) < city.cell_size_m / 2
    }),
  )
  return (
    <>
      <section className="section">
        <h2 className="between font-semibold">
          {district(id)}
          <span className="subtle">{period(d.slot)}</span>
        </h2>
        <Stat label="Komórka">{id}</Stat>
        <Stat label="Urządzeniominuty">{number(actual?.device_minutes ?? 0)}</Stat>
        <Stat label="Prognoza">{number(pred?.predicted_device_minutes, 1)}</Stat>
        <Stat label="Unikalne telefony">{number(actual?.unique_phones ?? 0)}</Stat>
      </section>
      <section className="section">
        <h2 className="font-semibold">Pomiary w okolicy</h2>
        <p className="subtle">Telefony z próbką GPS w tej godzinie. Agregat liczy jeden pomiar na minutę.</p>
        {nearby.map((p) => (
          <Row key={p.id} title={p.id} value="Profil i trasa" onClick={() => d.selectPhone(p)} />
        ))}
        {!nearby.length && <p>Brak próbek GPS.</p>}
      </section>
    </>
  )
}

function Evaluation() {
  const model = forecasts.metrics.find((r) => r.model === 'transitions-v1')
  const base = forecasts.metrics.find((r) => r.model === 'baseline')
  if (!model || !base) return <p className="section">Brak oceny modeli.</p>
  return (
    <section className="section">
      <h2 className="between font-semibold">
        Ocena modeli<span className="subtle">7 dni</span>
      </h2>
      <Stat label="Błąd MAE · mediana">{number(model.mae, 2)} min</Stat>
      <Stat label="Błąd MAE · poprzedni tydzień">{number(model.baseline_mae, 2)} min</Stat>
      <h3 className="pt-1 font-semibold">Następne miejsce</h3>
      <Stat label="Trafność top 1 / top 3">
        {pct(model.top1)} / {pct(model.top3)}
      </Stat>
      <Stat label="Najczęstszy cel · top 1">{pct(base.top1)}</Stat>
      <Stat label="Odpowiedzi modelu">
        {number(model.answers)} / {number(model.cases)}
      </Stat>
      <p className="subtle">Próba syntetyczna. Weryfikacja względem kolejnej wykrytej wizyty.</p>
    </section>
  )
}

export function ActivityView({ d }: { d: Dashboard }) {
  if (d.cell) return <Cell d={d} id={d.cell} />
  const projected = d.mode === 'forecast'
  const current = activity[d.slot],
    predictions = projections[d.slot]
  const valid = predictions.filter((r) => r.status === 'ok')
  const forecast = valid.length
    ? number(
        valid.reduce((s, r) => s + (r.predicted_device_minutes ?? 0), 0),
        1,
      )
    : '—'
  const cells = new Set(valid.map((r) => r.cell_id))
  const matched = valid.length
    ? number(current.reduce((s, r) => s + (cells.has(r.cell_id) ? r.device_minutes : 0), 0))
    : '—'
  const trips = population.flows.filter((r) => r.hour_ms === hours[d.slot]).reduce((s, r) => s + r.trips, 0)
  const duration = current.reduce((s, r) => s + r.device_minutes, 0)
  const prev = population.hours
    .filter((r) => r.hour_ms === hours[d.slot] - 24 * hour)
    .reduce((s, r) => s + r.device_minutes, 0)
  const change = !prev
    ? ''
    : prev === duration
      ? 'Bez zmian od wczoraj'
      : (duration > prev ? '↑ ' : '↓ ') + pct(Math.abs(duration - prev) / prev) + ' od wczoraj'
  const ranking = (projected ? valid : current)
    .map((r) => ({
      id: r.cell_id,
      value: 'device_minutes' in r ? r.device_minutes : (r.predicted_device_minutes ?? 0),
    }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id))
    .slice(0, 5)
  return (
    <>
      <section className="section">
        <div className="between text-muted-foreground">
          <span>{projected ? 'Prognoza · urz. min' : 'Aktywność · Manhattan'}</span>
          <span>{period(d.slot)}</span>
        </div>
        <div className="grid grid-cols-2 divide-x">
          <div>
            <div className={projected ? 'text-violet-600 dark:text-violet-300' : 'text-primary'}>
              <b className="text-xl">{projected ? forecast : number(current[0]?.observed_phones_in_area)}</b>
              {!projected && <span className="text-muted-foreground"> / {phones.length}</span>}
            </div>
            <span className="subtle">{projected ? 'Prognoza' : 'Telefony'}</span>
          </div>
          <div className="pl-4">
            <div className="text-xl font-bold">{projected ? matched : number(duration)}</div>
            <span className="subtle">{projected ? 'Pomiar' : 'Urządzeniominuty'}</span>
          </div>
        </div>
        {projected ? (
          <p className="subtle">
            {valid.length} z {predictions.length} stref ma co najmniej trzy porównywalne godziny. Porównujemy
            medianę dla tego dnia tygodnia z pomiarem w tych samych strefach.
          </p>
        ) : (
          <>
            <div className="between">
              <span className="flex items-center gap-1.5">
                <Grid2x2 size={14} className="text-primary" />
                {current.length} komórek
              </span>
              <span className="flex items-center gap-1.5">
                <Route size={14} className="text-primary" />
                {trips} przejazdów
              </span>
            </div>
            {change && <Stat label="Porównanie dobowe">{change}</Stat>}
          </>
        )}
      </section>
      <section className="section">
        <h2 className="between font-semibold">
          {projected ? 'Prognoza w strefach' : 'Najaktywniejsze strefy'}
          <span className="subtle">urz. min</span>
        </h2>
        <div>
          {ranking.map(({ id, value }, i) => (
            <Row
              key={id}
              onClick={() => d.selectCell(id)}
              title={
                <span className="flex items-center gap-2">
                  <span className="text-muted-foreground">0{i + 1}</span>
                  <span className="flex-1">
                    {district(id)}
                    <span className="mt-1 block h-1 rounded bg-secondary">
                      <span
                        className={'block h-full rounded ' + (projected ? 'bg-violet-400' : 'bg-primary')}
                        style={{ width: (100 * value) / ranking[0].value + '%' }}
                      />
                    </span>
                  </span>
                </span>
              }
              value={number(value, 1)}
            />
          ))}
          {!ranking.length && <p>Za mało obserwacji w tym oknie.</p>}
        </div>
      </section>
      {projected ? (
        <Evaluation />
      ) : (
        <section className="section">
          <Stat label="Prognoza · urz. min">
            <span className="text-violet-600 dark:text-violet-300">{forecast}</span>
          </Stat>
          <Stat label="Pomiar w tych samych strefach">{matched}</Stat>
          <Button
            variant="outline"
            size="sm"
            className="w-full text-xs"
            onClick={() => d.changeMode('forecast')}
          >
            Porównaj z pomiarem <ArrowRight />
          </Button>
        </section>
      )}
    </>
  )
}
