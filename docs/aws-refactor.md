# Plan i koszt jednego wydania dev

Audyt początkowy. Root dev wdrażał ECR, lake i jeden worker Clean (1 vCPU, 2 GiB, 600 s). Worker obsługiwał też features, ale rola nie czytała Clean. Trino i eksport istniały tylko w replay. API w cmd ładowało całe wydanie. Brakowało wejścia MQTT, orkiestracji, tożsamości i hostingu.

Kolejność prac i bramki lokalne

1. IoT i Firehose do istniejącego Raw, test planu z atrapą.
2. Wspólna obsługa dashboardu, testy HTTP i istniejące wydanie syntetyczne.
3. Batch dla Clean, features i ciężkiego przygotowania plików, Athena dla wspólnych SELECT, Lambda dla kontroli i przełączenia wydania. Sprawdzić izolację prób, ponowienia i plan Standard.
4. HTTP API według kontraktu, Cognito i CloudFront. Sprawdzić artefakty Go, zakresy, grupy i kompilację Vite.
5. Testy zgodności, lokalny replay, kontrola usuwania i aktualizacja dokumentacji. Odbiór AWS wymaga osobnej zgody.

Wstępny model dla 100 osób opiera się na 13 422 903 wierszach Raw, 13 396 243 Clean (405 MiB), 218 MiB lokalnych wyników SQL i 1,5 GiB GPS w out/sentinel90 i aktywnym wydaniu. Dla krótszych okien wygenerowano odrębne próby. Nie zakładamy liniowego wzrostu przy dodaniu urządzeń, liczba par rośnie kwadratowo.

## Pomiary i wybór compute

Pomiary lokalne na macOS arm64, pojedynczy przebieg bez sieci. Generator `cmd/seed -days N`, 100 syntetycznych osób, ziarno 42, od 2026-01-05. Dla 90 dni użyto istniejącego jeziora z tymi parametrami. Rozmiary z du -sk, czasy etapów z binarnego workera Go, pamięć z /usr/bin/time -l (maksymalny RSS). Cztery fragmenty Clean. To różne próby, składu telefonów nie należy porównywać jeden do jednego.

| Dni | Wiersze Raw → Clean | Obiekty Raw | Raw / Clean MiB | Clean s / RSS MiB | Features s / RSS MiB |
|---:|---:|---:|---:|---:|---:|
| 7 | 1 134 710 → 1 132 490 | 940 | 117 / 34 | 2,26 / 121 | 0,83 / 290 |
| 30 | 4 540 033 → 4 531 037 | 4 017 | 468 / 137 | 10,59 / 134 | 3,54 / 1 033 |
| 90 | 13 422 903 → 13 396 243 | 11 903 | 1 385 / 405 | 36,88 / 150 | 13,97 / 1 940 |

Dla 90 dni narzędzie raportowało również peak memory footprint features 2,89 GiB. Osobna próba Clean trwała 33,02 s. Rozmiaru szczytowego spool na dysku nie zmierzono. Jest zależny od całego wejścia. Osobny test regresji Trino wykorzystuje inny zbiór 8 949 060 wierszy.

| Etap | Decyzja | Ograniczenia i skalowanie |
|---|---|---|
| Plan i aktywacja | Dwie Lambdy ARM64, po 512 MiB i 45 s | Operacje na deskryptorach i wskaźniku S3, bez lokalnego dysku. Warunek ETag chroni przed wyścigiem. |
| Clean i Glue | Batch Fargate | Niski RSS, lecz tysiące sekwencyjnych GET, zapis fragmentów do /tmp i zmienny rozmiar wejścia. Przy małym oknie Lambda jest realna. Osobne pakowanie i utrzymanie drugiego trybu Clean daje małą oszczędność bez pomiarów S3. |
| Features | Batch Fargate | Historia w pamięci na jedno zadanie, koszt par zależy od liczby urządzeń. Bez dzielenia dnia na niezależne procesy. |
| Agregacje, profile, prognozy | Athena engine 3 | 13 wspólnych SELECT jako CTAS, 10 eksportów UNLOAD, kolejno w izolowanej bazie. Skalowanie po stronie usługi. Limit 2 GiB na zapytanie, 900 s na krok, metryki workgroup. |
| Eksport plików i indeksów | Batch Fargate | Wiele PUT i odczytów kontrolnych, 1,5 GiB GPS w symulacji. Worker sprawdza publikację i buduje cache. Oddzielna Lambda przełącza aktywne wydanie. |
| API | HTTP API i osobne Lambdy | 256 MiB i 5 s dla wskaźnika, 4096 MiB i 28 s dla analizy. Indeksy ładowane raz na ciepłą instancję, ponownie po zmianie wersji lub trybu. Zmierzyć zimny start i p95. |

W [wcześniejszym teście AnalyzeWeek](engineering-audit.md) mediana wyniosła 24,73 ms i 23,4 MB alokacji. Test nie obejmował transferu ani inicjalizacji API.

Stos aplikacji używa tego samego obrazu i definicji Batch (1 vCPU, 8 GiB, domyślne 20 GiB dysku, timeout 3600 s, worker 55 min). Kolejka ma 1 vCPU. Kosztem zapasu dla eksportu jest nadmiar pamięci w Clean. Przy równoległych wydaniach możliwy timeout oczekiwania. Minimalny smoke zachowuje 2 GiB, 600 s i limit skanu 10 MiB. [Limity Lambda](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) obejmują 10 240 MB RAM i /tmp, 1800 s standardowego wywołania oraz 6 MB odpowiedzi synchronicznej. Weryfikuj dostępność w regionie dev. Długi eksport przy 60 ms na operację S3 przekroczyłby 1800 s dla 90 dni.

### Szacunek USD za jeden przebieg

Scenariusz referencyjny us-east-1, stawki publiczne bez darmowych limitów i rabatów. Nie jest wyceną wdrożenia w wybranym regionie. InfraLens cost-estimate nie przyjmuje tego roota Terraform jako migawki CDK/Pulumi, więc model policzono bez grafu. Porównanie dotyczy compute oraz skanów, bez kosztu przechowywania, transferu, żądań S3, ECR, sieci, Step Functions, IoT, Firehose, Cognito, CloudWatch i ruchu użytkowników.

| Dni | Szacowane sekundy Batch Clean / features / eksport | Batch USD | Athena GB / USD | Batch + SQL + sterowanie USD | Alternatywa Lambda dla trzech zadań Go, bez SQL USD |
|---:|---:|---:|---:|---:|---:|
| 7 | 60 / 60 / 105 | 0,00475 | 0,23 / 0,00115 | 0,00592 | 0,00875 |
| 30 | 132 / 60 / 283 | 0,01003 | 0,57 / 0,00286 | 0,01291 | 0,03013 |
| 90 | 342 / 60 / 746 | 0,02425 | 1,70 / 0,00849 | 0,03276 | 0,08619 |

- Założenia dla porównywalnego szczegółowego eksportu syntetycznego. Clean = 2 × lokalny czas + 20 ms × liczba obiektów Raw. Features = 2 × lokalny czas. Eksport = 1 s na dobę + 3 operacje po 20 ms dla 112 plików GPS na dzień i 342 innych plików. Zaokrąglenie w górę do sekundy. Rzeczywiste v2 jest mniejsze. Transfery, próby i opóźnienia wymagają pomiaru.
- [Fargate Linux x86](https://aws.amazon.com/fargate/pricing/) dodaje w modelu 30 s startu na zadanie i minimum 60 s łącznie. Sekunda kosztuje 0,000011244 + 8 × 0,000001235 USD.
- [Lambda ARM64](https://aws.amazon.com/lambda/pricing/) przy tym samym czasie bez startu kontenera, odpowiednio 2, 4 i 8 GB × sekundy × 0,0000133334 USD. Sterowanie zakłada dwie funkcje po 1 s i 0,5 GB. Pomijamy opłatę za żądania i dodatkowy dysk. Samo API przy 4 GB i 1 s to około 0,000053 USD compute na wywołanie. Czasy CPU na platformach mogą się różnić.
- [Athena](https://aws.amazon.com/athena/pricing/) po 5 USD/TB. Przyjęto orientacyjnie większą z wartości 4 × rozmiar Clean i 23 × 10 MB. Skan zależy od wybranych kolumn, plików pośrednich i zaokrągleń każdego zapytania. Po autoryzacji dev zastąpić założenia DataScannedInBytes i czasami zadań. Limit workgroup działa na zapytanie i nie stanowi limitu rachunku.

## Przebieg w dev

Budowa lokalna wymaga `make lambda` i `make test-dashboard`. W pierwszej fazie istnieje tylko ECR. W drugiej ustawienie `application=true` po dostarczeniu digestu dołącza aplikację. Pusta mapa `device_certificates` pomija MQTT. Kluczem mapy jest phone_id, wartością ARN odrębnego, aktywnego certyfikatu testowego w tym samym koncie i regionie. Certyfikaty i klucze prywatne pozostają poza stanem aplikacji. Używać certyfikatów bez innych polityk i unikalnych klientów w koncie. W IoT Core client ID i drugi segment tematu muszą odpowiadać phone_id. Reguła ogranicza listę klientów według mapy. Przy większej flocie sprawdzić długość SQL reguły.

Firehose zapisuje nieskompresowany NDJSON pod raw/positions/v1/ingest_date=YYYY-MM-DD/mqtt/. Reguła dodaje LF. Błędy akcji trafiają do errors/iot/, prefiks błędów Firehose to errors/firehose/. Alarmy monitorują Failure, DeliveryToS3.DataFreshness i ExecutionsFailed. Niedostępny bucket wymaga interwencji, prefiks błędów nie zastępuje dostawy. Alarmy nie mają odbiorcy SNS.

Start ręczny z zamkniętym [manifestem Raw](pipeline.md) i deskryptorem Clean. Dla MQTT można użyć opisanego poniżej trybu `freeze`. Bufor dostawy nie wyznacza granicy dnia pomiaru. Zamknięcie listy obiektów jest jawne, bez automatycznego wyzwalania na pojedynczy PUT. Przykład wejścia maszyny dla gotowego testu

```json
{"job":"control/r01/duplicate-job.json","activate":true,"expected":""}
```

Pierwszy zapis wymaga braku wskaźnika. Dla kolejnego podaj w expected prefiks odczytany z aktywnego wydania. Starsze odcięcie jest odrzucane. Dla historii użyj activate=false. Nazwa wykonania Standard powinna być stała dla ponowienia tego samego startu. Nowe wykonanie otrzymuje losowy identyfikator work/ i bazę Glue. Wznowienie Clean opisano poniżej. Zmiana wejścia lub reguł wymaga nowego release_id. Nigdy nie zmieniaj deskryptora uruchomionego zadania. W SQL podstawiane są wyłącznie sprawdzone identyfikatory i nazwy zarządzane przez stos. [UNLOAD JSON](https://docs.aws.amazon.com/athena/latest/ug/unload.html) zapisuje części gzip w S3. Aktywacja następuje dopiero po odczycie kontrolnym i materializacji. Usunięcie bazy roboczej nie usuwa plików S3.

### Automatyczny start i zamrożenie wejścia

W dev przy `application=true` i `e2e=false` ustaw `schedule_minutes=60` lub `15`. Domyślne `null` pomija harmonogram i jego rolę. Włącz wejście MQTT przez `device_certificates`. [Scheduler](../infra/modules/workflow/schedule.tf) wywołuje tę samą maszynę do `expires_at`. Przekazuje `activate=true` i [planowy czas wywołania](https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-schedule-context-attributes.html) w `freeze.cutoff`. Domyślne okno obejmuje lokalną dobę odcięcia w America/New_York i 28 poprzednich dób treningowych.

Ręczna korekta jednej doby bez aktywacji może użyć następującego wejścia v1

```json
{"freeze":{"cutoff":"2026-03-10T12:00:00Z","from_local_date":"2026-03-08","until_local_date":"2026-03-09"},"activate":false}
```

- Podaj oba końce okna albo pomiń oba. Początek wchodzi do okna, koniec jest wyłączony. Najpóźniejszy dozwolony koniec to północ po lokalnym dniu odcięcia. W trybie `freeze` pomiń `job` i `expected`. [Prepare](../internal/jobs/freeze.go) zapamiętuje aktualny prefiks do warunkowej aktywacji. Odcięcie dostępności Raw jest niezależne od ograniczeń czasu w analizie historycznej.
- Prepare przegląda wyłącznie dostawy `ingest_date=*/mqtt/` z LastModified do chwili odcięcia włącznie. Sprawdza czas pomiarów, sortuje obiekty po kluczu i utrwala listę z czasami dostępności oraz SHA-256 w `control/mqtt/frozen/triggers/`. Zapis warunkowy wiąże okno, czas UTC i wartość `activate` z pierwszym wykonaniem Standard, również dla pustego okna. Analiza bez aktywacji nie blokuje publikacji tego samego zestawu. Ponowienie Prepare w tym wykonaniu odczytuje migawkę. Drugie wykonanie tego wyzwolenia kończy się w Skipped.
- Identyfikator wydania zależy od manifestu, dat i wersji reguł. Puste wejście i zgodność z aktywnym wydaniem pomijają Batch i Athenę. Kolejny start po awarii lub analizie bez aktywacji może ponownie przetworzyć ten sam zestaw. Trwające wykonania różnych wyzwoleń mogą się nakładać. Porównanie z aktywnym wydaniem nie zastępuje kolejki.
- Zmienione wejście otrzymuje `control/mqtt/frozen/<release_id>/input.json` i `job.json` zgodne z v1. Clean weryfikuje skrót całego obiektu. Dla tej ścieżki zlicza tylko pomiary z okna i zachowuje numery linii z oryginału. Gotowe zadania spoza tej ścieżki nadal odrzucają pomiary poza zakresem. Po późnej dostawie użyj nowego odcięcia. Do wznowienia dokładnie tego samego zestawu po awarii użyj zapisanego `job` zgodnie z procedurą poniżej.

**Eksperyment lokalny.** Hipoteza zakładała, że dłuższy interwał połączy małe dostawy w mniej analiz. Uruchom `go test -count=1 -v -run 'TestFreeze|TestScheduleIntervals' ./internal/jobs`. [Test](../internal/jobs/freeze_test.go) symuluje dostawy w minutach 5, 17, 18 i 55 oraz natychmiastową aktywację. Czas oczekiwania mierzymy od dostępności obiektu do najbliższego wyzwolenia.

| Interwał | Wyzwolenia | Analizy | Średnie oczekiwanie |
|---|---:|---:|---:|
| 15 min | 4 | 3 | 10 min |
| 60 min | 1 | 1 | 36 min 15 s |

Dla małego dev wybierz 60 minut, jeśli wystarcza odświeżanie godzinowe. Wariant 15 minut warto sprawdzić przy ostrzejszym celu świeżości po pomiarze czasu kolejki i kosztu analiz w AWS. Nowe wyzwolenie odczytuje ponownie obiekty dostępne w oknie. Przed przekroczeniem limitu 45 s Prepare lub 16 MiB migawki potrzebny będzie indeks obiektów.

### Odzyskiwanie wykonania

**Hipoteza.** Odczyt zatwierdzonego manifestu i partycji pozwoli wznowić Clean bez ponownego sortowania Raw. [Test na plikach](../tests/integration/boundaries_test.go) potwierdził osobne ścieżki po przerwaniu, odzyskanie po utracie odpowiedzi i brak kolejnych zapisów przy wznowieniu. [Atrapa S3](../internal/adapters/active_test.go) odnotowała jedną zmianę wskaźnika mimo utraty odpowiedzi i drugiego wywołania. Jeśli pełna weryfikacja Parquet przekroczy budżet czasu Clean, porównaj jej koszt z weryfikacją sum obiektów przez S3.

1. Po niejednoznacznym wyniku SubmitJob sprawdź historię Step Functions i zadania w kolejce stosu. Porównaj polecenie i RELEASE_IDS w DescribeJobs. Poczekaj na zakończenie działającego zadania. Przy nieznanym stanie wstrzymaj start. Workflow nie ponawia SubmitJob. Po potwierdzonym przerwaniu uruchom nowe wykonanie z tym samym wejściem. Jeśli mogło dojść do aktywacji, najpierw porównaj published/active.json z Release poprzedniego planu. Zgodny wskaźnik oznacza sukces.
2. Clean z flagą `-resume` sprawdza dokładny klucz clean.json. Dla zatwierdzonego wyniku porównuje deskryptor poza identyfikatorem próby fizycznej, wersję reguł, skrót zamrożonego manifestu Raw, rejestr urządzeń, bilans oraz partycje przez ScanClean. Zakładamy niezmienność obiektów Raw wskazanych w manifeście. Brak zatwierdzenia oznacza nowy losowy attempt_id w ścieżce Parquet i manifeście. W logach attempt_id pochodzi z deskryptora, a clean_attempt_id wskazuje fizyczny wynik. Równoległe próby rozstrzyga warunkowy zapis clean.json. Zwykłe CLI i ścisły tryb `-register-only` zachowują zasady v1.
3. [Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html) ponawia wybrane błędy usług Lambda i Athena najwyżej trzy razy z opóźnieniami do 3, 6 i 12 sekund oraz pełnym rozrzutem. SDK obsługuje transport S3 i Glue w granicach trzech prób. [Pakiet jobs](../internal/jobs/workflow.go) klasyfikuje błędy zadań. Worker przypisuje klasie kod wyjścia procesu, a handler Lambdy typ błędu. [Moduł workflow](../infra/modules/workflow/states.tf) kieruje oba rodzaje błędów trwałych do stanów Fail zgłaszających DataError i ConflictError. Dla Batch odpowiadają im kody 20 i 21 w Cause. Brak rozpoznanego kodu kończy przebieg jako ReleaseFailed.
4. Wdrażaj razem Prepare, Activate, obraz i definicję stanów po zakończeniu bieżących wykonań. Dotychczasowe wejście v1 z polem `job` pozostaje zgodne. Wewnętrzny plan wydziela Create i Drop z tablicy SQL. Każda instrukcja ma stały [ClientRequestToken](https://docs.aws.amazon.com/athena/latest/APIReference/API_StartQueryExecution.html) w obrębie próby, np. `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-create`. Dopiero udane CREATE DATABASE pozwala wykonać DROP DATABASE tej próby po sukcesie lub błędzie Map. Błąd SQL zawsze blokuje Export. Po przerwaniu całej maszyny, niepewnym CREATE lub błędzie DROP użyj [procedury sprzątania dev](terraform.md#usuwanie-dev).

### API i tożsamość

[HTTP API i REST API](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-vs-rest.html) obsługują wymagany model. HTTP API obsługuje integracje Lambda i [autoryzator JWT](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html) przy prostszej konfiguracji i niższej cenie żądania. Funkcje REST API takie jak plany użycia, walidacja modeli przez bramę czy bezpośrednia integracja WAF nie są wymagane. Parametry i uprawnienia sprawdza także Go.

Cognito dopuszcza konta zakładane przez administratora. SPA pobiera publiczne auth.json, używa [Authorization Code i PKCE S256](https://docs.aws.amazon.com/cognito/latest/developerguide/using-pkce-in-authorization-code.html), weryfikuje state i trzyma access token w pamięci. Lokalny Vite zachowuje poprzednie logowanie. HTTP API nie udostępnia SQL. Długie zapytania są częścią asynchronicznego wydania. CloudFront stosuje OAC, HTTPS, cache dla assets, brak cache dla API i przepisuje trasy SPA wyłącznie dla originu strony.

[Kontrakt tras](../contracts/v1/endpoints.json) jest osadzony w jednym bootstrapie ARM64. HANDLER wybiera operację osobnej funkcji. CI sprawdza rejestrację tras w Go i plan pełnego stosu z artefaktami. Nazwa handlera jest kluczem for_each. Zachowuj klucz przy zmianach limitów.

Każda funkcja HTTP czyta `published/active.json`. Pole `reads` wymienia dodatkowe dane wydania. Przykładowo `active` ma `[]`, a `device` ma `["devices", "gps"]`. [Moduł API](../infra/modules/api/main.tf) mapuje nazwy `devices`, `aggregate` i `gps` na dozwolone klucze S3. Odczyt GPS wymaga zakresu `sentinel/devices`. Pole rozszerza v1 bez zmiany żądań i odpowiedzi HTTP. Dekoder Go pomija dodatkowe metadane. Nowa konfiguracja Terraform wymaga pola przy każdej trasie, więc wdrażaj ją z odpowiadającym jej plikiem JSON i przebudowanym pakietem Lambda.

| Trasy pod /api/v1 | Warunek | Wynik |
|---|---|---|
| GET workspace, GET population, POST groups | sentinel/analytics i grupa analysts lub devices | Metadane, rozkłady z prognozą, ocena warunków. Szczegóły tylko z dodatkowym dostępem urządzeń. |
| GET releases/active | jak wyżej | AWS zwraca prefix, as_of_ms, schema_version. Lokalna trasa symulacji nadal zwraca pełny pakiet. Dashboard czyta workspace. |
| GET devices/{id}, GET tracks/{hour}, POST groups/activity, GET predictions | sentinel/devices oraz grupa devices, przypięta symulacja v3 | Historia z GPS, godzina mapy, tygodniowe statystyki, indeks prognoz i metryk. |

Zachowano [formaty i przykłady dashboardu](publication.md). W AWS pola zapytań mają limit 8192 bajtów, ciało grup 32 KiB. Odpowiedź po gzip maksymalnie 4 MiB przed Base64, powyżej HTTP 413. Błędy handlera mają pole error. Przy 90 dniach zmierzono gzip workspace 827 313 B, population dla tygodnia 404 917 B i pełnej historii jednego urządzenia 1 626 114 B. Prywatne indeksy Go v1 mają 226 157 471 B oraz 3 078 075 B dla agregatów. Drugi usuwa członków, wektory, małe grupy, GPS i referencje przed zapisaniem. Cache ma limit 512 MiB i wymaga zgodnych wersji workera i Lambdy. Nie jest publicznym formatem wymiany. Zmiany niezgodne wymagają nowej wersji klucza i ponownej materializacji. Nowa tabela features.confirmations rozszerza katalog v1 bez zmiany formatu Parquet. Konsumenci sprawdzający liczbę tabel muszą przyjąć 19 pozycji.

### Spójność odczytów API

**Hipoteza i wynik lokalny.** Dla dwóch żądań analityka do tej samej instancji [test Lambdy](../cmd/lambda/api_test.go) wykazał dwa odczyty wskaźnika bez TTL i jeden z TTL 30 s. Przy 30 s Lambda ponownie czyta wskaźnik. Zostawiamy TTL dla workspace, population i groups bez dostępu do szczegółów. Jeżeli opóźnienie przełączenia przekroczy wymagania odbiorców, skróć TTL lub ustaw zero.

Autoryzacja obowiązuje przy każdym żądaniu. Po timeoutach i odpowiedziach S3 429, 500, 502, 503 lub 504 przy odczycie wskaźnika wolno użyć agregatu przez mniej niż 5 minut od ostatniego potwierdzenia. Błąd nie odnawia tego czasu. Po zmianie wydania lub trybu odczytu Lambda ładuje właściwy indeks. Brak bezpiecznej kopii, błąd uprawnień S3 lub nieważny wskaźnik daje 503. Żądania szczegółowe i odczyt samego wskaźnika zawsze sprawdzają S3.

Nowe nagłówki v1 to np. `X-Release-ID: work/id/published/r/v/` i `X-Release-Stale: true`. Pełny prefiks rozróżnia też fizyczne próby. Wdróż Lambdy przed SPA. Starszy klient ignoruje nagłówki, nowy wymaga identyfikatora w AWS. Lokalny Vite nadal czyta jedno wydanie bez tych nagłówków.

[Dashboard](../dashboard/src/lib/consistency.ts) pokazuje ostrzeżenie, jeśli otrzymał starszą kopię. Przy rozbieżności odrzuca odpowiedź i raz przeładowuje stronę z ponownym logowaniem PKCE, aby usunąć także stan workspace i grup. Po przeładowaniu wysyła `X-Refresh-Release: 1` z pominięciem TTL. Kolejna rozbieżność kończy pobieranie błędem. W dev porównaj ten wariant z domyślnym, licząc odczyty wskaźnika i odpowiedzi z flagą stale osobno dla zimnych i ciepłych instancji.
