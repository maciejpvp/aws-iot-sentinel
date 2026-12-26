# Obserwowalność wydania dev

[Eksperyment 1](cloud-architect.md) · [Plan dashboardu](../infra/modules/observability/dashboard.tf) · [Procedura dev](dev.md)

[Root dev](../infra/envs/dev/monitoring.tf) przekazuje do [modułu observability](../infra/modules/observability/) ARN workflow, identyfikator API, nazwy grup logów oraz opcjonalnie regułę IoT i strumień Firehose. Moduł tworzy wspólny temat SNS, alarmy, filtr i dashboard. Usługi tworzą własne grupy logów wraz z uprawnieniami do zapisu.

[Logger Go](../internal/observability/logger.go) obsługuje jeden etap jednej próby. Punkt wejścia wywołuje `observability.Start(os.Stdout, stage)`, uzupełnia identyfikatory oraz liczniki i kończy przez `logger.Finish(err)`. Worker przekazuje `os.Getenv` do `logger.Batch`. Liczniki Features trafiają do tego samego JSON co czas etapu. Lokalny czas Clean obejmuje sam etap po przygotowaniu danych. Poniższe pomiary ścienne obejmują cały proces.

**Hipoteza.** Udany eksport historyczny i brak uruchomienia mogą pozostawić ten sam aktywny wynik. Sygnałem świeżości jest potwierdzony zapis wskaźnika S3. Ponowne odczytanie tego samego wskaźnika po konflikcie nie odnawia wieku.

Przy `application=true` otwórz dashboard CloudWatch o nazwie stosu. Wspólny temat `terraform output -raw alarm_topic` powstaje dla aplikacji lub MQTT. Do pomiaru dostawy potrzebna jest potwierdzona subskrypcja testowa. Stos nie wybiera odbiorcy. Bez niej alarm trafia do SNS, ale operator nie otrzyma wiadomości.

## Cele początkowe dla syntetycznego dev

| SLI | SLO | Okno |
|---|---|---|
| Błędy akcji IoT i najstarszy rekord Firehose | 0 błędów, świeżość ≤ 600 s | suma i maksimum co minutę, gdy działa MQTT |
| Zakończenie workflow błędem lub timeoutem | powiadomienie w ciągu 5 minut od zakończenia | dwa alarmy, każdy po 1 zdarzeniu w minucie |
| Czekanie na Batch | ≤ 300 s od wejścia w stan do startu workera, w tym start kontenera | każde uruchomione zadanie |
| Czas etapów | Prepare i Activate ≤ 45 s każdy, Clean, Features i Export ≤ 55 min każdy (E2E 14 min), Analytics ≤ 60 min (E2E 15 min) | każda próba |
| Bilans Clean | Raw − Clean − odrzucone − duplikaty = 0, niska dokładność jest podzbiorem Clean | każde zatwierdzenie |
| Wiek aktywnego wydania | < 30 min na koniec oczekiwanego okna | raz dziennie o HH:30 UTC, tylko po włączeniu |
| Błędy HTTP i p95 czasu odpowiedzi | 0 odpowiedzi 5xx i 0 nieoczekiwanych 4xx w teście poprawnych żądań, p95 ≤ 2 s | 5 min z ruchem, łącznie dla API |

To proponowane progi do kalibracji w dev. SNS obejmuje wejście, awarię, timeout całego workflow i brak publikacji. Pozostałe wskaźniki służą diagnostyce. Timeout zadania przechwycony przez Catch kończy się błędem workflow. Sprawdź historię stanu, aby ustalić przyczynę.

**Okno publikacji.** Domyślne `publication_hour_utc = null` pomija alarm i filtr. Wartość `7` oczekuje aktywacji codziennie w [07:00, 07:30) UTC. Nie uruchamia workflow. [Filtr](../infra/modules/observability/publication.tf) liczy tylko `published=true`. Alarm wymaga 30 kolejnych pustych minut. Poza oknem wyrażenie zwraca 1, więc cisza jest dozwolona. Włącz przed początkiem pełnego okna. Spóźniona dostawa logu może dać fałszywy alarm. Przed ponowieniem sprawdź `published/active.json`.

**Diagnostyka.** W Logs Insights wybierz grupy Batch, prepare i activate z dashboardu. Filtruj po trzech polach, np. `filter run_id = "nyc" and release_id = "v01" and attempt_id = "a01" | sort @timestamp asc`. Prepare przekazuje obiekt `IDs` do Batch i Activate. Starszy worker pomija dodatkowe zmienne. Wdrażaj razem definicję stanów, obraz i Lambdy. Przed poprawnym odczytem żądania identyfikatory mogą być puste. Czas Analytics obejmuje Map i końcowy DROP, od wejścia do Map do wejścia do Export. Wpisy o błędach zawierają opcjonalny kod z pakietu jobs, np. `"error_code":"CONFLICT"`. Starsze wpisy można nadal filtrować po `result`. Pole clean_attempt_id wskazuje fizyczną próbę Clean, gdy różni się ona od attempt_id z deskryptora. Przy braku startu sprawdź historię Step Functions. Wiek liczymy od aktywacji, niezależnie od daty syntetycznych pomiarów. Brak wiersza w ostatnich 24 h oznacza nieznany wiek. Identyfikatory są wyłącznie w logach. Dashboard korzysta z metryk usług i zapytań do logów. Jedyna własna metryka `Published` nie ma wymiarów.

## Pomiar lokalny

Dwa przebiegi `make test-local` w oddzielnych kopiach, wersja bazowa `7437226` i ta sama baza ze zmianą kroku 1. Czas ścienny w sekundach obejmuje start poleceń, a dla SQL również start i sprzątanie Trino 477. Zestaw [NYC](../internal/demo/fixture.go), PCG(42, 1), 8 fragmentów, od 2 lutego do 4 marca 2026 bez ostatniego dnia, America/New_York. Skrót wejścia SHA-256 w obu manifestach wyniósł `b560e818473b024814f9ed00bab324d6101110bdd9cab0a96be02846b3129971`.

| Wersja | Generator i Clean | Features | SQL | Publikacja | Weryfikacja |
|---|---:|---:|---:|---:|---:|
| Bazowa | 34,965 | 10,990 | 47,284 | 13,526 | 6,341 |
| Krok 1 | 39,721 | 13,946 | 49,260 | 18,599 | 9,047 |

W obu przebiegach 8 949 060 Raw i Clean, 0 duplikatów, 6797 wizyt, 6006 przejazdów, 406 tras i 20 042 epizody. Zmieniła się kolejność elementów tablic w 153 plikach. Po posortowaniu ich zawartość była zgodna. [Test Go](../internal/observability/logger_test.go) sprawdza też bilans 4 → 3 + 1 i korelację po błędzie. Pojedyncza para pomiarów nie rozstrzyga o narzucie.

**Decyzja.** Pozostawiamy metryki usług i logi z jednodniową retencją. Jeśli potrzebny będzie wiek po dobie ciszy lub niezależna weryfikacja zapisu po utraconej odpowiedzi S3, dodamy okresowy odczyt wskaźnika.

**Odbiór AWS jest otwarty.** W osobnym dev z potwierdzoną subskrypcją sprawdź błąd danych, przekroczenie czasu całego wykonania i pełne okno bez startu. Dla każdej próby odejmij od czasu odbioru SNS czas zakończenia albo koniec okna. Sprawdź też okno z aktywacją, eksport bez aktywacji, ciszę poza oknem i [usunięcie stosu](terraform.md#usuwanie-dev).
