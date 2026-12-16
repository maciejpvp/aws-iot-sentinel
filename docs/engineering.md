# Jak piszemy i uruchamiamy kod

[Projekt](../README.md) · [Architektura AWS](architecture.md) · [Plan testów](testing.md) · [Terraform](terraform.md)

**Decyzja projektowa.** AWS jest platformą docelową. Kod aplikacji piszemy w Go, infrastrukturę w Terraformie, a agregaty zbiorowe w SQL Atheny. Pierwszy działający przekrój ma działać na laptopie bez konta AWS. Tych samych reguł i kontraktów używamy w chmurze. Poniższe ścieżki i polecenia to plan implementacji.

## Jeden właściciel każdej reguły

| Odpowiedzialność | Jedno źródło logiki | Lokalnie | AWS |
|---|---|---|---|
| Odczyt manifestu, kontrola NDJSON, konflikty, deduplikacja, czas UTC, projekcja i Clean | Go, etap clean | Pliki NDJSON → Parquet | Ten sam worker w AWS Batch, S3 → S3 |
| Postoje, klastry, podróże, pary, historia dostępna na moment decyzji | Go, etap features | Parquet w katalogu roboczym | Ten sam worker w AWS Batch na Fargate |
| Raporty minutowe, profile, przepływy i predykcje | Wspólne pliki SELECT | Trino w przypiętej wersji dla testów SQL | Athena i materializacja CTAS |
| Manifest publikacji, kontrola referencji, eksport wycinków | Go, etap publish | Katalog wydania | Ten sam worker z adapterem S3 |
| Kolejność zadań, oczekiwanie i ponowienia | Kontrakty kroków i definicja Step Functions w Terraformie | Prosty przebieg poprawnej ścieżki oraz bezpośrednie testy błędów poszczególnych kroków | Step Functions Standard i integracje zarządzane |
| MQTT, autoryzacja, buforowanie, dostawa | Reguła IoT i konfiguracja Firehose w Terraformie | Odtwarzanie przykładowych wejść i rezultatów | AWS IoT Core i Firehose |

Wariant startowy przenosi również tworzenie Clean do Go. Dzięki temu nietypowe rekordy, kontrola kluczy i lokalna projekcja mają jedno zachowanie przed zapisaniem Parquet. Glue Data Catalog pozostaje katalogiem tabel. Athena wykonuje analizy zbiorowe. Terraform definiuje zasoby, lecz nie liczy cech i nie koduje progów detekcji. Dashboard odczytuje wyniki.

## Plan repozytorium

Jeden moduł Go i wspólny cykl wydania. Katalog twórz dopiero wraz z pierwszym plikiem, który go potrzebuje.

```text
AGENTS.md                   zasady obowiązujące przy kolejnych zmianach
go.mod, go.sum              przypięte zależności Go
cmd/worker/                 punkt wejścia etapów clean, features, publish
cmd/replay/                 narzędzie lokalne do odtwarzania zdarzeń i uruchamiania etapów
internal/telemetry/         dekodowanie, walidacja i normalizacja próbek
internal/mobility/          reguły czasowe i przestrzenne, stan detekcji
internal/jobs/              wykonanie zadania, konfiguracja i granice I/O
internal/adapters/          pliki, S3 i integracje SDK dodawane w miarę potrzeb
contracts/                  wersjonowane schematy wejść, wyników i tabel
analytics/sql/              wspólne zapytania i oddzielne otoczki materializacji
configs/                    parametry reguł i zestawów syntetycznych
testdata/                   małe przykłady, zdarzenia, oczekiwane wyniki
tests/integration/          lokalny przepływ między komponentami
tests/emulator/             opcjonalny profil AWS Emulator dla adapterów SDK
tests/aws/                  jawnie uruchamiane testy w wydzielonym środowisku
infra/modules/              zasoby grupowane według funkcji systemu
infra/envs/                 konfiguracje wdrożeń sandbox i prod
dashboard/                  widok danych opublikowanych
```

Testy jednostkowe i komponentowe Go trzymamy przy pakietach. Ustawienia narzędzi, obrazów i zależności w repozytorium. Nie zapisujemy sekretów, stanów Terraform, pełnych danych GPS ani wyników eksperymentów w Git.

## Granice w Go

1. **Czyste przetwarzanie.** Funkcje dostają rekordy, parametry i jawny czas odcięcia. Nie odczytują środowiska, zegara systemowego, sieci ani ustawień SDK. Typy SDK kończą się w adapterach. Zwykła funkcja wystarcza do obliczenia odległości.
2. **Przypadek użycia.** Zadanie sprawdza wersję i zakres manifestu, otwiera strumienie, wywołuje reguły, zapisuje wynik i raport. Przyjmuje context.Context dla operacji I/O oraz anulowania. Mały interfejs definiuje pakiet korzystający z operacji, np. otwarcie wskazanego obiektu. Gdy wystarczy io.Reader, używamy go bez własnego interfejsu.
3. **Wstrzykiwanie zależności.** Funkcja startowa składa konkretne zależności przez konstruktory. Lokalne pliki, klient SDK i testowy czytnik błędów są podmieniane tylko na tej granicy. Nie tworzymy uniwersalnej abstrakcji nad S3, kolejek ani własnego silnika orkiestracji.
4. **Cienkie wejścia.** CLI oraz zadanie Batch dekodują ten sam opis zadania i wywołują ten sam przypadek użycia. Jeżeli potrzebna będzie Lambda, jej handler przetłumaczy konkretny kontrakt zdarzenia i wywoła istniejącą funkcję. Nie powtarzamy walidacji domenowej w handlerze.
5. **Konfiguracja.** Progi, CRS, strefa, odcięcia i ziarna pochodzą z jednego wersjonowanego zestawu parametrów. Flagi uruchomienia wybierają lokalizację obiektów, poziom logowania i limity zasobów. Tryb lokalny nie zmienia znaczenia danych. Ustawienia zadania sprawdzamy przed pierwszym zapisem.

### Przykład wywołania tego samego zadania

```text
wejście lokalne: połącz magazyn plików z katalogiem testu
wejście Batch: połącz adapter S3 z klientem AWS SDK for Go v2
oba wejścia:
    odczytaj opis zadania i konfigurację reguł
    zbuduj CleanJob z magazynem i parametrami
    wykonaj CleanJob z kontekstem i tym samym manifestem
    zwróć status, liczniki oraz klucz manifestu wynikowego

CleanJob:
    przetwarzaj obiekty wskazane przez manifest
    dziel odczyty według event_date UTC i stabilnego fragmentu identyfikatora telefonu
    dla każdego fragmentu posortuj dane, rozstrzygnij duplikaty i konflikty
    zapisz Parquet do lokalizacji próby i sprawdź bilans
    po sukcesie wszystkich fragmentów zatwierdź manifest etapu
```

Fragmentowanie jest wewnętrzne. Nie tworzymy partycji Glue na telefon. Łączymy małe wyniki według daty. gap_s uwzględnia ostatni pomiar z poprzedniej partycji. Dane nie muszą przyjść w kolejności. Etap features przenosi stan przez północ. Dla par porównuje wszystkie potrzebne telefony w tej samej ramie czasu, również z różnych fragmentów. Test ze zmienioną kolejnością plików i liczbą fragmentów ma dać te same rekordy.

## SQL bez drugiej implementacji

Każdy agregat ma pojedynczy plik SELECT ze stabilnymi nazwami relacji wejściowych. Lokalny test przygotowuje małe, jawnie typowane relacje w Trino z wyników Go. Jeden plik SELECT generuje dany wynik. Zadanie Go nie tworzy drugiej wersji tych agregatów. W AWS widoki lub nazwy tabel wskazują właściwe partycje Glue. Otoczka może zmieniać jedynie źródło, katalog, sposób zapisu oraz parametry techniczne. Filtry czasu, połączenia, rankingi i mianowniki pozostają we wspólnej treści. Nie przepisujemy ich do Go na potrzeby laptopa.

[Silnik Athena 3](https://docs.aws.amazon.com/athena/latest/ug/engine-versions-reference-0003.html) korzysta z rozwoju Trino i Presto. Lokalne przejście zapytania w Trino nie dowodzi identycznego działania Atheny. Dla funkcji specyficznej dla AWS wymagany jest mały test bezpośrednio w Athenie. Test porównuje z ręcznie wyliczonym wynikiem, bez alternatywnej implementacji reguły.

## Zależności AWS i odporność

- Klient produkcyjny używa AWS SDK for Go v2, domyślnej konfiguracji regionu i poświadczeń roli zadania. Tylko jawnie włączony profil integracyjny może wskazać [BaseEndpoint wybranej usługi](https://docs.aws.amazon.com/sdk-for-go/v2/developer-guide/configure-endpoints.html) z testowymi poświadczeniami. Nie zmieniamy globalnego resolvera. W produkcji odrzucamy własne endpointy testowe.
- Tryb plikowy nie inicjalizuje SDK ani pobierania poświadczeń. Do sprawdzenia żądań SDK można użyć lokalnego serwera HTTP lub małej atrapy klienta. Profil [AWS Emulator](testing.md#aws-emulator) składa ten sam adapter S3 z klientem wskazującym lokalny endpoint. Kod zadania nie rozpoznaje emulatora.
- Klucze z manifestu są względne wobec przydzielonego obszaru. Odrzucamy ścieżki wychodzące poza katalog lub prefiks. Obiekt wejściowy jest niezmienny. Manifest zawiera identyfikator wersji albo sumę kontrolną zawartości. Zmiana treści pod tym samym kluczem przerywa próbę.
- Błędy danych są trwałe. Przejściowe błędy transportu obsługuje ograniczone ponawianie SDK, a awarię całego zadania obsługuje orkiestrator. Każde wywołanie ma limit czasu. Ponowienie nie może opublikować częściowego albo podwójnego wydania.
- Próby zapisują osobne wyniki. Zatwierdzenie manifestu wymaga warunkowego zapisu chroniącego przed równoległą publikacją. Spóźniona próba nie może cofnąć aktywnego wydania. Logujemy run_id, release_id, attempt_id, etap, czas, liczniki i kod błędu. Surowe pozycje i identyfikatory telefonów pozostają poza logami.
- Przed pełnym przebiegiem mierzymy czas, pamięć, lokalny dysk tymczasowy, operacje S3 i skanowanie Athena dla tygodnia. Obraz Go promujemy po identyfikatorze digest. Gdy zadanie przekracza budżet, najpierw sprawdzamy fragmentowanie i profil zużycia zasobów. Zmiana silnika wymaga powtórzenia testów zgodności.

## Kolejność wdrażania

| Etap | Zakres | Warunek zakończenia |
|---|---|---|
| 1 | Kontrakt v1, próbki, przypięte narzędzia i lokalne clean w Go | Bez poświadczeń powstaje zweryfikowany Parquet z Raw, łącznie z testem konfliktu |
| 2 | Terraform dla S3, katalogu, Atheny i minimalnego wykonania Batch | Walidacja i testy planu bez AWS, opcjonalnie test adaptera S3 z AWS Emulator, następnie mały test odczytu Parquet w sandboxie |
| 3 | Stan detektorów Go, SQL profili i prognoz, lokalny eksport | Powtarzalny przebieg od Raw do manifestu z testem braku danych z przyszłości |
| 4 | Step Functions, publikacja, obserwowalność i test awarii | Ten sam zestaw daje zgodne wyniki lokalnie i na AWS, ponowienie jest bezpieczne |
| 5 | Reguła IoT Core, Firehose i osobny test MQTT | Zgodny kontrakt Raw i potwierdzona izolacja urządzeń na AWS |
| 6 | Test 7 dni, następnie 84 dni i widok OSM | Raport kosztów, jakości i pokrycia z porównaniem modeli bazowych |
