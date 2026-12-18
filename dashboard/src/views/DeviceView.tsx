import { ArrowLeft, ArrowRight } from 'lucide-react'
import {
  coords,
  phones,
  number,
  pct,
  placeLabel,
  placeName,
  time,
  start,
  end,
  lastPoint,
  manifest,
} from '../lib/release'
import { reviewFor } from '../lib/selection'
import { center } from '../lib/map'
import type { Review } from '../lib/types'
import type { Dashboard } from '../hooks/useDashboard'
import { Button } from '../components/ui/button'
import { NativeSelect } from '../components/ui/native-select'
import { Row, Stat } from '../components/Details'

function EvidenceView({ d, r }: { d: Dashboard; r: Review }) {
  const q = r.points[r.index]
  return (
    <section className="section">
      <h2 className="font-semibold">
        {d.phone.id} · {r.source_id}
      </h2>
      <Stat label="Początek wyjścia">{time(r.end_ms, true)}</Stat>
      <Stat label="Potwierdzenie">{time(r.review_end_ms - 1, true)}</Stat>
      <div className="between rounded-md border bg-muted p-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Poprzedni pomiar"
          disabled={!r.index}
          onClick={() => d.sample(r, r.index - 1)}
        >
          <ArrowLeft />
        </Button>
        <div className="text-center">
          <b className="text-sm">{time(q.measured_ms, true)}</b>
          <p className="subtle">
            Próbka {r.index + 1} z {r.points.length}
          </p>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Następny pomiar"
          disabled={r.index === r.points.length - 1}
          onClick={() => d.sample(r, r.index + 1)}
        >
          <ArrowRight />
        </Button>
      </div>
      <Stat label="Szerokość">{q.lat_deg.toFixed(6)}°</Stat>
      <Stat label="Długość">{q.lon_deg.toFixed(6)}°</Stat>
      <Stat label="Promień dokładności">±{number(q.accuracy_m, 1)} m</Stat>
      <Stat label="Dostępny od">{time(q.available_ms, true)}</Stat>
      <p className="subtle">Klucz pomiaru w Raw</p>
      <code className="break-all">
        {manifest.run_id} / {d.phone.id} / {q.measured_ms}
      </code>
    </section>
  )
}

export function DeviceView({ d }: { d: Dashboard }) {
  if (d.review) return <EvidenceView d={d} r={d.review} />
  const { profile: p, events: e, id } = d.phone
  const q = lastPoint(d.phone, d.now)
  const rhythm = p.rhythm.find((r) => !r.weekend)
  const minute = (n: number) => time(start + ((rhythm!.anchor_min + n) % 1440) * 60000)
  const trips = e.trips.filter((t) => t.start_ms >= start && t.start_ms < end)
  const pairs = e.pairs.filter((a) => a.together_s > 0).sort((a, b) => b.together_s - a.together_s)
  const decision = Math.max(...p.predictions.filter((r) => r.decision_ms <= d.now).map((r) => r.decision_ms))
  const targets = p.predictions
    .filter((r) => r.decision_ms === decision && r.rank > 0)
    .sort((a, b) => a.rank - b.rank)
  return (
    <>
      <section className="section">
        <div className="between">
          Urządzenie
          <NativeSelect
            size="sm"
            aria-label="Telefon"
            value={id}
            onChange={(e) => d.selectPhone(phones.find((a) => a.id === e.target.value)!)}
          >
            {phones.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Stat label="Ostatni pomiar">
          {q && d.now - q.measured_ms <= 45000
            ? time(q.measured_ms, true) + ' · ±' + number(q.accuracy_m, 1) + ' m'
            : 'Luka GPS'}
        </Stat>
        {d.truth.length > 0 && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={d.compare} onChange={(e) => d.setCompare(e.target.checked)} />{' '}
            Porównaj z truth
          </label>
        )}
      </section>
      <section className="section">
        <h2 className="between font-semibold">
          Hipotezy miejsc <span className="subtle">Ocena 0–1</span>
        </h2>
        {(['home', 'work'] as const).map((key) => {
          const c = p[key],
            title = key === 'home' ? 'Dom' : 'Praca'
          const place = p.places.find((a) => a.place_id === c?.place_id)
          if (!c || !place)
            return (
              <Stat key={key} label={title}>
                Brak rozstrzygnięcia
              </Stat>
            )
          return (
            <Row
              key={key}
              title={title + ' · ' + c.place_id}
              sub={
                (c.status === 'stable' ? 'Stabilny wynik' : 'Niepewny wynik') +
                ' · ' +
                number(c.eligible_days) +
                ' dni'
              }
              value={number(c.score, 2)}
              onClick={() => d.setCamera(center(coords(place), 6))}
            />
          )
        })}
        {rhythm && (
          <Stat label="Typowe wyjście · dni robocze">
            {minute(rhythm.p10_min)}–{minute(rhythm.p90_min)}
          </Stat>
        )}
        <p className="subtle">Powtarzalne postoje nie potwierdzają zamieszkania ani zatrudnienia.</p>
      </section>
      <section className="section">
        <h2 className="font-semibold">Przejazdy i dowody</h2>
        {trips.map((t) => {
          const item = d.phone.evidence.find((v) => v.source_id === t.from_visit_id)
          const review = item && reviewFor(item, d.phone.points)
          return (
            <Row
              key={t.from_visit_id}
              title={placeName(p, t.origin) + ' → ' + placeName(p, t.destination)}
              sub={time(t.start_ms) + ' – ' + time(t.end_ms) + ' · ' + number(t.distance_m / 1000, 1) + ' km'}
              value={<span className="text-primary">{review ? 'GPS' : 'Trasa'}</span>}
              onClick={() => (review ? d.sample(review) : d.visit(t.start_ms))}
            />
          )
        })}
        {!trips.length && <p>Brak przejazdów.</p>}
      </section>
      <section className="section">
        <h2 className="between font-semibold">
          Następne miejsce {targets.length > 0 && <span className="subtle">Decyzja {time(decision)}</span>}
        </h2>
        {targets.map((t) => (
          <Stat key={t.candidate_id} label={placeLabel(p, t.candidate_id)}>
            {pct(t.share)}
          </Stat>
        ))}
        <p className="subtle">
          {targets.length
            ? 'Udział w ' + number(targets[0].sample_count) + ' historycznych przejściach.'
            : 'Brak rankingu dla tej chwili.'}
        </p>
      </section>
      <section className="section">
        <h2 className="font-semibold">Współobecność</h2>
        {pairs.slice(0, 4).map((pair) => {
          const other = phones.find((a) => a.id === (pair.phone_a === id ? pair.phone_b : pair.phone_a))
          return (
            other && (
              <Row
                key={other.id}
                title={other.id}
                sub={number(pair.episodes) + ' epizodów · ' + number(pair.moving_s / 60) + ' min w ruchu'}
                value={number(pair.together_s / 60) + ' min'}
                onClick={() => d.selectPhone(other)}
              />
            )
          )
        })}
        {!pairs.length && <p>Brak wspólnych epizodów.</p>}
        {e.encounters
          .filter((a) => a.kind === 'moving')
          .slice(0, 3)
          .map((a) => (
            <Row
              key={a.encounter_id}
              title={'Wspólny ruch · ' + time(a.start_ms) + ' – ' + time(a.end_ms)}
              onClick={() => d.visit(a.start_ms)}
            />
          ))}
        <p className="subtle">Bliskość urządzeń nie dowodzi relacji między ludźmi.</p>
      </section>
    </>
  )
}
