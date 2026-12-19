# Kontrakt danych · v1

[Projekt](../README.md) · [Przetwarzanie](architecture.md) · [Wnioskowanie](analysis.md)

[Przykłady rekordów źródłowych](pipeline.md) · [Przykłady tabel wynikowych](processing.md) · [Kontrakt dashboardu](publication.md)

## Właściciele kontraktów

Typy Go i ich dekodery określają format [pomiaru](../contracts/v1/position.go) i [manifestu wejścia](../contracts/v1/manifest.go). Ten sam dekoder pomiaru obsługuje MQTT i pojedynczy wiersz [Raw](../internal/telemetry/raw.go). Odrzuca nieznane i powtórzone pola. Wersję pomiaru wskazuje prefiks Raw, a manifestu pole `schema_version`. Telefon nie dodaje pola wersji.

[Specyfikacja 19 tabel](../contracts/v1/tables.json) definiuje kolejność kolumn, typy Glue, dopuszczalność null, jednostki, klucze logiczne i uporządkowane partycje typu string. [Przykłady](../testdata/tables.json) to niezależne wiersze bez kluczy partycji. Testy porównują ze specyfikacją przykłady oraz rzeczywisty schemat Parquet dla `clean.positions`. [Moduł lake](../infra/modules/lake/) odczytuje z tej samej specyfikacji kolumny i partycje tabeli Glue `positions`. Wspólne SELECT utworzą clean.reporting, agregaty dobowe, profile i prognozy.

Nowe pole opcjonalne wymaga testu odczytu starszego zestawu i aktualizacji konsumenta przed producentem. Zmiana typu, znaczenia, klucza lub pięciopolowego formatu Raw wymaga nowej wersji, osobnego prefiksu i planu migracji. Zachowujemy próbki poprzedniej wersji i jawnie odrzucamy nieobsługiwane wersje.

## Granice wejścia v1

- Dla współczesnych danych syntetycznych `measured_ms` i `available_ms` mają 13 cyfr. Ten warunek wykrywa omyłkowe użycie sekund i mikrosekund. Clean odrzuca pomiar późniejszy niż dostępność jego obiektu. Zakres konkretnego przebiegu należy do konfiguracji zadania.
- Obiekt Raw musi zawierać co najmniej jeden rekord. Każdy kończy się pojedynczym LF. Limit 128 KiB na wiersz bez LF ogranicza pamięć czytnika przy uszkodzonym pliku.
- [Manifest](../testdata/control/r01/input.json) ma źródło `fixture` lub `mqtt`, strefę czasową oraz niepustą listę obiektów. Każdy klucz jest unikalny, względny i zgodny z `raw/positions/v1/ingest_date=YYYY-MM-DD/…`. W v1 wybieramy SHA-256 bajtów obiektu łącznie z końcowym LF. Opcjonalne `expected` podaje dodatnią liczbę unikalnych pomiarów dla każdego wymienionego telefonu.

## Format i czas

S3 Raw przechowuje nieskompresowany NDJSON UTF-8. Clean używa Parquet z kompresją Zstandard. Typy w tabelach podano w zapisie Glue. JSON UTF-8 dla manifestów i wycinków dashboardu. Wszystkie czasy zdarzeń to bigint w milisekundach Unix UTC. Doba aktywności jest liczona w America/New_York, również przy zmianie czasu. Przedziały [start_ms, end_ms). Długości liczymy na osi UTC. Dzień lokalny ma 23, 24 lub 25 godzin.

## raw.positions · pięć pól pomiarowych

| Kolumna | Typ Glue | Znaczenie |
|---|---|---|
| phone_id | string | Stały pseudonim urządzenia w przebiegu, bez imienia i roli |
| measured_ms | bigint | Czas pomiaru, unikalny w obrębie telefonu |
| lat_deg | double | WGS84, −90 do 90 |
| lon_deg | double | WGS84, −180 do 180 |
| accuracy_m | double | Dodatni, skończony promień o deklarowanym pokryciu 68% |

Brak odczytu oznacza brak wiersza. Dane są niepuste. W obrębie run_id kluczem jest (phone_id, measured_ms). Identyczne powtórzenie liczymy raz. Konflikt wartości pod jednym kluczem trafia do kwarantanny i blokuje publikację do wyjaśnienia.

**Metadane techniczne.** run_id wskazuje zestaw wejściowy z manifestu. Ścieżka obiektu wiąże pomiary z available_ms, czyli chwilą dostępności obiektu w S3 lub jej odpowiednikiem w teście. Pola techniczne dołączamy przy odczycie. Telefon wysyła wyłącznie pięć pól z tabeli.

| Warstwa | Przykładowy prefiks S3 | Organizacja |
|---|---|---|
| Raw | raw/positions/v1/ingest_date=2026-03-03/ | NDJSON, jedna linia na pomiar, partycja techniczna string według czasu przyjęcia |
| Clean | clean/positions/v1/run_id=r01/release_id=v01/attempt_id=a01/event_date=2026-03-02/ | Parquet po walidacji. Data UTC z measured_ms, najwcześniejszy available_ms dla identycznych powtórzeń |

Katalog `attempt_id` izoluje zapisy prób. Klucze partycji Glue pozostają trzy — `run_id`, `release_id` i `event_date`. [Adapter Glue](../internal/adapters/glue.go) wskazuje lokalizację z [zatwierdzonego manifestu Clean](pipeline.md#4-manifest-etapu-clean).

**Trzy zegary.** Pomiar z 3 marca o 02:00 UTC należy do partycji Clean z 3 marca. W Nowym Jorku przypada na 2 marca o 21:00. Jeśli zostanie dostarczony 4 marca, pierwotne zamknięcie profilu za 2 marca jeszcze go nie uwzględnia.

**Rozmiar.** Firehose decyduje o granicach obiektów Raw. Małe pliki łączyć przy tworzeniu Clean. Bez partycji po telefonie, godzinie czy parze. Małe tabele profili grupować fizycznie w całe wydania, z datą jako kolumną.

## Tabele pochodne

Wszystkie klucze obowiązują w obrębie run_id i release_id. Te dwa pola są technicznymi kluczami partycji wydania. Duże tabele pozycji mają dodatkowo event_date. Identyfikatory, klasy i statusy są string, pola z końcówką _ms są bigint, daty lokalne date, liczności bigint, odległości, udziały i czasy w sekundach double. Współrzędne x_m, y_m oznaczają metry na wschód i północ od umownego środka 40,75°N, 73,99°W w lokalnej projekcji azymutalnej równoodległościowej WGS84.

| Tabela | Jeden wiersz i klucz | Najważniejsze pola |
|---|---|---|
| clean.positions | telefon i measured_ms | pięć pól pomiarowych, available_ms, x_m, y_m, gap_s, quality_flag |
| clean.reporting | telefon i minute_ms | reports, avg_accuracy_m, max_gap_s |
| features.visits | visit_id | phone_id, start_ms, end_ms, place_id, x_m, y_m, radius_p90_m, coverage, is_open boolean |
| features.places | telefon, place_id i as_of_date | środek, rozrzut, first_seen_ms, last_seen_ms, visit_days, dwell_s |
| features.trips | trip_id | phone_id, from_visit_id, to_visit_id, start_ms, end_ms, distance_m, coverage, route_id |
| features.routes | telefon, route_id i as_of_date | from_place_id, to_place_id, representative_trip_id, trip_count, distinct_days, duration_p50_s |
| features.encounters | encounter_id | phone_a, phone_b, start_ms, end_ms, kind, median_distance_m, crowd_p50, coverage |
| features.place_day | telefon, place_id i local_date | dwell_s, visits, arrivals, departures, longest_stay_s, observed_s |
| features.pair_day | uporządkowana para i local_date | together_s, moving_s, stationary_s, both_observed_s, episodes, context_count |
| profiles.daily | telefon i as_of_date | first_motion_ms, home_exit_ms, exit_lower_ms, exit_upper_ms, return_ms, observed_s, coverage, day_type |
| profiles.claims | claim_id | phone_id, as_of_date, kind, candidate_id, window_start, window_end, support_days, eligible_days, score, status, reason |
| profiles.evidence | claim_id, source_table, source_id, feature i local_date | direction (supports lub contradicts), contribution |
| profiles.rhythm | telefon, as_of_date, day_type i zdarzenie | p10_min, p50_min, p90_min jako int względem kotwicy rytmu, sample_days, anchor_min int |

Nazwy „telefon” i „para” w kluczach oznaczają phone_id oraz phone_a < phone_b. window_start i window_end to daty lokalne. Miejsce i trasa mają identyfikatory lokalne dla telefonu. Przy połączeniu lub podziale klastrów zachować mapowanie poprzedników. Nie porównywać identyfikatorów miejsc dwóch osób jako dowodu bliskości. Pola exit_lower_ms i exit_upper_ms określają granice niepewnego wyjścia przy luce. Przy braku luki mogą być puste. Dopuszczalne null dla brakujących pomiarów pochodnych, końca otwartej wizyty, nieznanych miejsc, tras i kandydatów. Niepewność nie jest zerem.

## Wyniki agregatora

| Tabela | Klucz w wydaniu | Wynik |
|---|---|---|
| population.hourly | cell_id, hour_ms | unique_phones, device_minutes, observed_phones_in_area |
| population.flows | hour_ms, origin_cell_id, destination_cell_id | trips, unique_phones |
| predictions.next_place | phone_id, decision_ms, model, rank | from_place_id, candidate_id, share, sample_count, status |
| predictions.activity | cell_id, hour_ms, decision_ms, model | predicted_device_minutes, sample_hours, status |

Dla braku odpowiedzi rank = 0, kandydat i jego udział są puste. Dla rankingu pozycje zaczynają się od 1. Godzina prognozowana i chwila wydania prognozy są oddzielne. Definicje opisuje [kontrakt prognoz](prediction.md).

## Osobne dane odniesienia

- **truth** jest opcjonalny dla danych testowych i zawiera przypisania osoby do urządzenia w czasie, oddzielne ślady osoby i telefonu, faktyczne miejsca i ich funkcje, harmonogram snu, zmian, wizyt i podróży, planowane kontakty oraz wspólne pojazdy. Trasy przechowywać jako odcinki z czasami i wierzchołkami, umożliwiające odtworzenie pozycji w chwili pomiaru. Identyfikatory wywnioskowane i prawdziwe są niezależne.
- **public_map** to opcjonalny katalog obrysów budynków OSM i publicznych kategorii lokali. Nie zawiera list pracowników, klientów ani mieszkańców. Wyniki wzbogacone oznaczyć osobną wersją. W wariancie GPS-only geometria miasta służy wyłącznie do prezentacji.
- **control** zawiera wersje, zakres czasu, manifesty i parametry obliczeń. Ziarna generatora, przydziały scenariuszy i ukryte role pozostają po stronie autora zestawu testowego.

## Eksport do dashboardu 2D

Lokalny wariant podkładu OSM `district.geojson` zawiera ulice, przystanki, obrysy budynków, wodę i tereny zielone. Przy eksporcie wyników przeliczamy lokalne x_m i y_m na współrzędne WGS84 w kolejności [długość, szerokość]. Podkład służy wyłącznie do prezentacji. Opcjonalny katalog kategorii lokali pozostaje osobnym źródłem dla analityki.

Manifest JSON wydania indeksuje pliki po dacie, telefonie i godzinie. Oddzielne pliki dla podkładu mapy, dziennych profili, zagregowanych tras, epizodów par i godzinnych próbek GPS. Uproszczony ruch dzielnicy ma krok 60 s. Pełne pozycje i koła dokładności są pobierane dla wybranego telefonu. Osobny manifest ewaluatora udostępnia warstwę prawdy. Każdy wycinek wskazuje release_id i czas obowiązywania. Odtwarzacz nie miesza wersji.
