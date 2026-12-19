# aws-iot-sentinel · analiza mobilności na AWS

**Analiza populacji · lokalne wydanie NYC · odbiór AWS w toku**

System przyjmuje pozycje GPS telefonów i rekonstruuje z historii w S3 ruch populacji, rutyny urządzeń i przewidywane kolejne miejsca. W demonstracji używamy syntetycznych telefonów i obserwacji w rzeczywistym układzie ulic OpenStreetMap. Przykładowy obszar to Nowy Jork. Dane OSM opisują geografię. Zachowania i relacje pochodzą z danych testowych.

![Dwie ścieżki wejścia do S3 i wspólna analiza](docs/flow.svg)

## Historia populacji

[Generator Raw i odtworzenie 90 dni](docs/population.md) obsługują fikcyjne osoby, wiele urządzeń, zmienną jakość GPS oraz presety od 100 do 100 000 osób. Dla lokalnej historii użyj `go run ./cmd/seed -days 90 -output out/lake` po utworzeniu `out/`, a następnie `bash tests/local/run.sh out/lake`. Do przeliczenia potrzebny jest Docker.

## Dashboard React i REST API

Uruchom `make dashboard` i otwórz [http://127.0.0.1:5173](http://127.0.0.1:5173). Polecenie uruchamia serwer deweloperski Vite i lokalne API w Go na porcie 8080. Ctrl+C zatrzymuje oba procesy. Potrzebujesz Go z [go.mod](go.mod), GNU Make, Bash, curl, Node.js 22.13+ i npm. Pierwsza kompilacja pobiera zależności npm. Bez aktywnego wydania potrzebny jest też Docker z około 4 GiB pamięci na [lokalny przebieg Trino](docs/testing.md#zintegrowane-wydanie-lokalne). Nie potrzeba konta AWS.

Dashboard otwiera przegląd ostatnich siedmiu dni w godzinie z największą liczbą telefonów z przemieszczeniem netto ≥100 m. Przy remisie wybiera ostatnią taką godzinę. Lewy panel zawiera widoki, filtry i porównania. Zapisany widok zachowuje filtry, zakres i rodzaj analizy w sesji karty przeglądarki. Użyj strzałki w nagłówku, żeby cofnąć wybór. **⌘K** lub **Ctrl+K** wyszukuje rejony, kategorie, miejsca i postacie z symulacji.

Wybierz rejon lub powtarzalny przepływ, następnie grupę i miejsce. Lista osób w pobliżu obejmuje cały wybrany okres, z możliwością zawężenia do godziny. Wybór osoby otwiera profil na środku ekranu. Po prawej znajdziesz szczegóły urządzenia i dowody. Zgodność rytmu ruchu oznacza liczbę godzin z taką samą klasą przemieszczenia, bez godzin niepełnych. Sama zgodność ani współobecność nie potwierdza znajomości.

Przykład regresyjny z `make test-local` obejmuje 30 dni historii 100 telefonów fikcyjnych osób w wieku 18–87 lat z 29 narodowościami. Oś odtwarza okres od 2 lutego do 3 marca 2026 w Nowym Jorku. W kalendarzu wybierz daty i godziny, a następnie **Zastosuj**. Skróty dolnego panelu obejmują 1, 7 lub 30 lokalnych dni. Panel przełącza się między trendem, rytmem aktywności i strukturą ruchu. W sekcji **Grupy → Populacja** wybierz pytanie z panelu lub zbuduj grupę, a następnie wybierz miarę, A i B. [Raporty syntetyczne](docs/publication.md#grupy-kreator-i-porównanie) pokazują m.in. częstość i czas postojów przy miejscach publicznych, rozkład pór dnia oraz różnice między tygodniem roboczym i weekendem. Tryb **Urządzenia** zachowuje filtry ruchu i porównania godzinowe. Widok **Prognozy** pokazuje liczby telefonów (w grupach wieku właścicieli), poprzednią dobę oraz przedział P10–P90. Puste punkty oznaczają interpolację, pełne oznaczają odczyty GPS. `make dashboard` ponownie wykorzystuje aktywne wydanie. Profile osoby i telefonu pobierają szczegóły dla wybranego okresu. **Trasa** otwiera próbki przejazdu, **GPS** pokazuje dowody wyjścia. Dla starszych wydań symulacji sprzed v3 oraz po zmianach reguł lub SQL wykonaj `make test-local` i ponownie uruchom dashboard. [Zasady agregacji i izolacji symulacji](docs/publication.md#dashboard-i-rest-api).

## Start lokalny

Zainstaluj Go w wersji z [go.mod](go.mod), Terraform w wersji z [.terraform-version](.terraform-version) i GNU Make. W katalogu głównym uruchom kolejno

```sh
make bootstrap
make test
make replay
make test-infra
```

Pierwsze polecenie pobiera moduły Go i dostawcę Terraform. Powyższe polecenia działają bez konta AWS, Dockera i emulatora. Na platformie z obsługą detektora wyścigów uruchom też `make test-race`.

`make replay` uruchamia [worker Clean](cmd/worker/main.go) na plikach. Wypisuje katalog tymczasowy i klucz manifestu z liczbą wierszy oraz sumami SHA-256. Dla b29a z powtórzeniem zobaczysz `raw=4 clean=3 duplicates=1`. [Pozostałe scenariusze](docs/testing.md#lokalny-przebieg-clean) obejmują konflikt, opóźnienie i zmianę czasu. Testy Terraform korzystają wyłącznie z atrap i planów.

[Test wizyt i miejsc](docs/testing.md#wizyty-i-miejsca) przechodzi od syntetycznego Raw przez Clean Parquet do dwóch migawek historii telefonu. Sprawdza wizytę przez północ i przerwę w pomiarach. Uruchom go osobno poleceniem `go test -count=1 -run '^TestVisitReplay$' -v ./tests/integration`. Samo `make replay` nadal kończy się na Clean.

## Go i Terraform od pierwszego etapu

[Architektura aplikacji dev i koszty dla 7, 30 i 90 dni](docs/aws-refactor.md) obejmują wejście MQTT, Step Functions, HTTP API, Cognito i CloudFront. Pełna aplikacja jest opcjonalna. Budują ją `make lambda` oraz `make test-dashboard`. Domyślny test AWS pozostaje małym testem Clean.

Etap Clean działa na plikach oraz z adapterem S3 przez AWS SDK for Go v2. Opcjonalny test `make test-emulator` uruchamia [AWS Emulator](docs/testing.md#aws-emulator) w Dockerze. Ten sam worker w [obrazie kontenera](Dockerfile) obsługuje AWS Batch na Fargate. Po zapisie manifestu Clean wskazuje w Glue partycje zatwierdzonej próby. Athena odczytuje Parquet i zapisuje wyniki w oddzielnym buckecie.

**Test płatny** wymaga [jawnej konfiguracji dev](docs/dev.md). `make test-aws` tworzy stos, uruchamia próbkę b29a, porównuje wynik z lokalnym i usuwa zasoby. `make cleanup-aws` służy do ponowienia sprzątania. Pierwszy cykl i ponowne wdrożenie pod tym samym identyfikatorem czekają na weryfikację w AWS.

## Plan wdrożenia

Realizujemy [sześć faz](docs/roadmap.md). Jedynym środowiskiem AWS jest obecnie **dev**. Stos jest tymczasowy. [Pełne usuwanie dev](docs/terraform.md#usuwanie-dev) obejmuje również dane, obrazy, logi i wyniki zapytań. Potrzebne wyniki należy pobrać przed zniszczeniem stosu.

[Plan repozytorium](docs/engineering.md) · [Testy lokalne i AWS](docs/testing.md) · [Moduły Terraform](docs/terraform.md) · [Zasady kolejnych zmian](AGENTS.md)

## Zakres docelowego MVP

1. **S3 Raw jako punkt startowy demonstracji.** Wstawiamy gotowy zestaw plików NDJSON z historią 100 telefonów. Test obejmuje rzeczywiste zasoby AWS od jeziora danych po publikację.
2. **Przetwarzanie na AWS.** Worker Go w AWS Batch przygotowuje Clean w Parquet według daty pomiaru UTC i oblicza wizyty, trasy oraz epizody par. Glue Data Catalog opisuje tabele. Athena liczy agregaty, profile i prognozy.
3. **Odtworzony obraz dzielnicy i predykcje.** Agregator publikuje historię dostępnych obserwacji, rozkłady aktywności, przewidywane następne cele oraz wyniki testu na późniejszych dniach.
4. **Prosta mapa 2D.** Podkład OSM, zakres czasu, natężenie ruchu, wybór telefonu, dowody i prognoza. Żadna funkcja analizy nie zależy od renderowania mapy.
5. **Docelowe wejście urządzeń.** Telefon publikuje przez MQTT do AWS IoT Core. Reguła kieruje rekord do Amazon Data Firehose, który buforuje go przed S3. Osobny test obejmuje cały transport od urządzenia.

Pełny generator miasta, symulacja ruchu ulicznego i rozbudowana wizualizacja pozostają poza MVP. [Wcześniejszy projekt symulatora](docs/simulator/README.md) zachowujemy jako materiał do ewentualnego generatora testów.

W dalszym planie [graf współobecności](docs/roadmap.md#dalszy-plan--graf-współobecności) pozwoli zbadać grupy urządzeń i zmiany ich składu w czasie. Zaczniemy od analizy w Go. Amazon Neptune pozostaje opcjonalnym eksperymentem po MVP.

## Dokumentacja

| Dokument | Zakres |
|---|---|
| [Architektura AWS](docs/architecture.md) | Granice testów, odpowiedzialność usług, role, wykonanie i koszty |
| [Kontrakty danych](docs/data.md) | Surowe pozycje, partycje, wersje i tabele analityczne |
| [Wejście i S3 Clean](docs/pipeline.md) | MQTT, NDJSON, manifest, walidacja i przykład pomiaru |
| [Metody analizy](docs/analysis.md) i [pseudokod obliczeń](docs/processing.md) | Rekonstrukcja historii na podstawie GPS i jakość dowodów |
| [Predykcja i agregaty populacji](docs/prediction.md) | Punkt prognozy, modele bazowe, ocena bez wiedzy z przyszłości |
| [Publikacja](docs/publication.md) | Step Functions, manifest wyników, mapa i testy kontraktów |
| [Demo z gotowego jeziora](docs/demo.md) | Konfiguracja danych testowych, zakres i kryteria odbioru |

## Parametry referencyjne

Proponowany okres obejmuje 84 dni lokalne od 2 lutego 2026 do 27 kwietnia z wyłączeniem końca, w strefie America/New_York. Przy dokładnie jednym pomiarze co 15 s, przed lukami, daje to 48 360 000 pozycji dla 100 telefonów. W tym okresie zegar przechodzi na czas letni. Test kosztowy zaczynamy od tygodnia, test predykcji obejmuje pełną historię.

Na tym etapie Nowy Jork jest wymiennym przykładem. Wybór regionu AWS, budżetu wdrożenia i dostawcy podkładu mapy pozostaje otwarty.
