import { Combobox } from '../components/ui/Combobox'
import { placeName, placeDetails } from '../lib/places'
import { Sections } from '../components/Sections'
import { EvidenceButton } from './Trips'
import { routeFilter } from '../lib/trips'
import { Help } from '../components/Help'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import {
  coords,
  workspace,
  phones,
  number,
  pct,
  time,
  date,
  hours,
  hour,
  lastPoint,
  manifest,
} from '../lib/release'
import { reviewFor } from '../lib/selection'
import { center } from '../lib/map'
import type { Review } from '../lib/types'
import type { Dashboard } from '../hooks/useDashboard'
import { Button } from '../components/ui/button'
import { MatchLegend, PlaceIcon, Row, Stat } from '../components/Details'

const phoneOptions = phones.map(({ id }) => ({ value: id, label: id }))

function EvidenceView({ d, r }: { d: Dashboard; r: Review }) {
  const q = r.points[r.index]
  return (
    <section className="section">
      <h2 className="font-semibold">
        {d.phone!.id} · {r.source_id}
        <Help name="dowód GPS">
          Próbki z okna dowodu zawierają początek i wykluczają koniec. Dokładność jest promieniem w metrach.
        </Help>
      </h2>
      <Button variant="ghost" onClick={d.closePanel}>
        <ArrowLeft /> Wróć do przejazdów
      </Button>
      <Stat label={r.trajectory ? 'Początek trasy' : 'Początek wyjścia'}>
        {date(r.end_ms)} · {time(r.end_ms, true)}
      </Stat>
      <Stat label="Ostatnia próbka">
        {date(r.points.at(-1)!.measured_ms)} · {time(r.points.at(-1)!.measured_ms, true)}
      </Stat>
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
          <b className="text-sm">
            {date(q.measured_ms)} · {time(q.measured_ms, true)}
          </b>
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
        {manifest!.run_id} / {d.phone!.id} / {q.measured_ms}
      </code>
    </section>
  )
}

export function DeviceView({ d }: { d: Dashboard }) {
  if (d.review) return <EvidenceView d={d} r={d.review} />
  const { profile: p, events: e, id } = d.phone!
  const companion = phones.find((a) => a.id === workspace.companions?.[id])
  const owner = d.phone!.owner
  const q = lastPoint(d.phone!, d.now)
  const historical = d.tracks[id]?.findLast((point) => point[0] <= d.now)
  const stamp = historical?.[0]
  const trips = e.trips
  const from = hours[d.lo],
    until = hours[d.hi] + hour
  const pairs = e.pairs.filter((a) => a.together_s > 0).sort((a, b) => b.together_s - a.together_s)
  const decision = Math.max(...p.predictions.filter((r) => r.decision_ms <= d.now).map((r) => r.decision_ms))
  const targets = p.predictions
    .filter((r) => r.decision_ms === decision && r.rank > 0)
    .sort((a, b) => a.rank - b.rank)
  return (
    <>
      <Sections
        label="Sekcje inspektora"
        items={['Telefon', 'Miejsca', 'Trasy', 'Więcej']}
        value={d.inspector}
        change={(item) => {
          d.setInspector(item)
          document.querySelector('.details')?.scrollTo(0, 0)
        }}
      />
      {d.inspector === 'Telefon' && (
        <>
          <section className="section">
            <button
              className="text-primary"
              onClick={() => {
                d.setPerson(!d.person)
                if (!d.person) d.navigate('people')
              }}
            >
              {d.person ? 'Urządzenie · ' + id : 'Osoba · ' + owner.firstName + ' ' + owner.lastName}
            </button>
            <h2 className="text-base font-semibold">
              {owner.firstName} {owner.lastName}
              <Help name="profil osoby">
                Dane właściciela pochodzą z rejestru symulacji. Pomiary w zakresie dotyczą wybranego telefonu.
              </Help>
            </h2>
            <p className="subtle">
              {owner.age} lat · {owner.nationality}
            </p>
            <div className="between">
              Urządzenie
              <Combobox
                aria-label="Telefon"
                value={id}
                onValueChange={(next) => d.selectPhone(phones.find((a) => a.id === next)!)}
                options={phoneOptions}
              />
            </div>
            <Stat label="Ostatni pomiar">
              {stamp && d.now - stamp <= 45000 && !q
                ? time(stamp, true) + ' · GPS'
                : q && d.now - q.measured_ms <= 45000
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
            <h2>
              Pomiary dostępne do końca godziny
              <Help name="pomiary GPS">
                Znaki wskazują czas pomiarów telefonu w godzinie. Przy przerwie powyżej 45 sekund pozycja jest
                niedostępna.
              </Help>
            </h2>
            <Combobox
              aria-label="Przejdź do pomiaru"
              value=""
              onValueChange={(next) => {
                if (next) d.seek(+next)
              }}
              options={[
                { value: '', label: 'Wybierz pomiar' },
                ...(d.tracks[id] ?? [])
                  .filter(([t]) => t < d.sampleNow.HourMS + hour)
                  .map(([value]) => ({ value, label: time(value, true) })),
              ]}
            />
            <div className="relative h-7 bg-muted overflow-hidden">
              {d.tracks[id]
                ?.filter((p) => p[0] < d.sampleNow.HourMS + 3600000)
                .map(([t]) => (
                  <button
                    key={t}
                    tabIndex={-1}
                    aria-label={time(t, true)}
                    title={time(t, true)}
                    className="absolute top-0 min-w-0 h-full bg-primary/50 hover:bg-primary"
                    style={{ left: (t - d.sampleNow.HourMS) / 36000 + '%', width: '0.4%' }}
                    onClick={() => d.seek(t)}
                  />
                ))}
            </div>
            {historical && stamp && d.now - stamp <= 45000 && (
              <Stat label="Pozycja względem początku siatki">
                {number(historical[1] / 10)} m E · {number(historical[2] / 10)} m N
              </Stat>
            )}
          </section>
          {d.person && (
            <>
              {companion && (
                <section className="section">
                  <Row
                    title="Wspólny dojazd w scenariuszu"
                    value={companion.owner.firstName}
                    onClick={() => d.selectPhone(companion, true)}
                  />
                </section>
              )}
            </>
          )}
        </>
      )}
      {d.inspector === 'Miejsca' && (
        <>
          <section className="section">
            <h2 className="between font-semibold">
              Hipotezy · punkty 0–1
              <Help name="hipotezy miejsc">
                Oceny domu i pracy dotyczą wydania. Wynik opiera się na postojach w kwalifikujących się
                dniach. Miejsca pokazujemy dla wybranego okresu.
              </Help>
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
                  title={title + ' · ' + placeName(p, c.place_id)}
                  sub={
                    (c.status === 'stable' ? 'Stabilny wynik' : 'Niepewny wynik') +
                    ' · ' +
                    number(c.eligible_days) +
                    ' dni · ' +
                    placeDetails(p, c.place_id)
                  }
                  value={number(c.score, 2)}
                  onClick={() => {
                    d.navigate('map')
                    d.moveTo(center(coords(place), 6))
                  }}
                />
              )
            })}
            <p className="subtle">Powtarzalne postoje nie potwierdzają zamieszkania ani zatrudnienia.</p>
          </section>
          <section className="section">
            <h2 className="font-semibold">
              Postoje w wybranym okresie
              <Help name="postoje">
                Zakończone wizyty urządzenia w okresie, zsumowane dla miejsca. Nazwa OSM jest przybliżona.
              </Help>
            </h2>
            <MatchLegend />
            {p.places
              .filter((a) => a.visits > 0)
              .sort((a, b) => b.dwell_s - a.dwell_s)
              .map((a) => (
                <Row
                  key={a.place_id}
                  title={
                    <>
                      <PlaceIcon kind={p.labels?.[a.place_id]?.kind} /> {placeName(p, a.place_id)}
                    </>
                  }
                  sub={
                    'Wizyty: ' + a.visits + ' · Dni: ' + a.visit_days + ' · ' + placeDetails(p, a.place_id)
                  }
                  value={number(a.dwell_s / 3600, 1) + ' h'}
                  onClick={() => {
                    d.navigate('map')
                    d.moveTo(center(coords(a), 6))
                  }}
                />
              ))}
            {!p.places.some((a) => a.visits > 0) && <p className="subtle">Brak zakończonych postojów.</p>}
          </section>
        </>
      )}
      {d.inspector === 'Trasy' && (
        <>
          <section className="section">
            <h2 className="font-semibold">
              Powtarzalne przejazdy
              <Help name="powtarzalne przejazdy">
                Liczba tras między miejscami telefonu w różnych dniach wybranego okresu.
              </Help>
            </h2>
            {e.recurring.map((r) => (
              <Row
                key={r.First}
                title={placeName(p, r.Origin) + ' → ' + placeName(p, r.Destination)}
                sub={r.Trips + ' przejazdów · ' + r.Days + ' dni'}
                onClick={() => d.showTrips(routeFilter(r))}
              />
            ))}
            {!e.recurring.length && (
              <p className="subtle">Brak tej samej pary miejsc w różnych dniach zakresu.</p>
            )}
          </section>
          <section className="section">
            <h2 className="font-semibold">
              Całe przejazdy przecinające okres · {trips.length}
              <Help name="przejazdy">
                Liczba całych podróży telefonu przecinających okres. Długość w kilometrach pomija luki powyżej
                180 s. GPS otwiera okno dowodu wyjścia.
              </Help>
            </h2>
            <p className="subtle">
              {date(from)} {time(from)} – {date(until - 1)} {time(until - 1)} ·{' '}
              {number(d.phone!.points.length)} próbek GPS · długość z odcinków GPS, bez łączenia luk ponad 180
              s
            </p>
            {trips.map((t) => {
              function trajectory() {
                const route = reviewFor(
                  {
                    source_id: t.from_visit_id,
                    end_ms: t.start_ms,
                    review_start_ms: t.start_ms,
                    review_end_ms: t.end_ms,
                  },
                  d.phone!.points,
                )
                if (route) d.sample({ ...route, trajectory: true })
                else d.showTrips({ trip: t.from_visit_id })
              }
              return (
                <div
                  className="flex items-center [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1"
                  key={t.from_visit_id}
                >
                  <Row
                    title={placeName(p, t.origin) + ' → ' + placeName(p, t.destination)}
                    sub={
                      date(t.start_ms) +
                      ' · ' +
                      time(t.start_ms) +
                      ' – ' +
                      time(t.end_ms) +
                      ' · ' +
                      number(t.distance_m / 1000, 1) +
                      ' km'
                    }
                    value="Trasa"
                    onClick={trajectory}
                  />
                  <EvidenceButton d={d} trip={t} />
                </div>
              )
            })}
            {!trips.length && <p>Brak przejazdów.</p>}
          </section>
        </>
      )}
      {d.inspector === 'Więcej' && (
        <>
          <section className="section">
            <h2 className="between font-semibold">
              Następne miejsce{' '}
              <Help name="prognozę miejsca">
                Udział celu w historycznych przejściach dostępnych w chwili decyzji. Prognoza dotyczy
                wybranego telefonu.
              </Help>
              {targets.length > 0 && (
                <span className="subtle">
                  Decyzja {date(decision)} {time(decision)}
                </span>
              )}
            </h2>
            {targets.map((t) => (
              <Stat key={t.candidate_id} label={placeName(p, t.candidate_id)}>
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
            <h2 className="font-semibold">
              Współobecność
              <Help name="współobecność">
                Minuty wspólnych epizodów telefonów w wybranym okresie. Pokazujemy do czterech par i trzy
                epizody ruchu.
              </Help>
            </h2>
            <p className="subtle">Bliskość urządzeń nie dowodzi relacji między osobami.</p>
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
                  title={date(a.start_ms) + ' · Wspólny ruch · ' + time(a.start_ms) + ' – ' + time(a.end_ms)}
                  onClick={() => d.visit(a.start_ms)}
                />
              ))}
          </section>
        </>
      )}
    </>
  )
}
