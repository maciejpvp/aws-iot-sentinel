# aws-iot-sentinel · analiza mobilności na AWS

**Phase 6 · lokalny dashboard 2D · integracja AWS czeka na wdrożenie**

System przyjmuje pozycje GPS telefonów i rekonstruuje z historii w S3 ruch populacji, rutyny urządzeń i przewidywane kolejne miejsca. W demonstracji używamy syntetycznych telefonów i obserwacji w rzeczywistym układzie ulic OpenStreetMap. Przykładowy obszar to Nowy Jork. Dane OSM opisują geografię. Zachowania i relacje pochodzą z danych testowych.

![Dwie ścieżki wejścia do S3 i wspólna analiza](docs/flow.svg)

## Dashboard React i REST API

Uruchom `make dashboard` i otwórz [http://127.0.0.1:5173](http://127.0.0.1:5173). Polecenie uruchamia serwer deweloperski Vite i lokalne API w Go na porcie 8080. Ctrl+C zatrzymuje oba procesy. Potrzebujesz Go z [go.mod](go.mod), GNU Make, Bash, curl, Node.js 22.13+ i npm. Pierwsza kompilacja pobiera zależności npm. Bez aktywnego wydania potrzebny jest też Docker z około 4 GiB pamięci na [lokalny przebieg Trino](docs/testing.md#zintegrowane-wydanie-lokalne). Nie potrzeba konta AWS.

Skrót **⌘K** lub **Ctrl+K** otwiera wyszukiwanie telefonu i aktywnej strefy. Wybierz **Gęstość** i kliknij strefę, aby zobaczyć telefony w okolicy. W widoku **Urządzenia** wybierz `p017` i przejazd z przyciskiem **GPS**. Strzałki przełączają kolejne pomiary potwierdzające wyjście. W **Prognozach** porównasz przewidywaną aktywność z pomiarem w tych samych strefach. Panel po lewej przewija się niezależnie od mapy. Ikona słońca lub księżyca przełącza motyw.

Demo obejmuje 30 dni historii 26 syntetycznych telefonów. Oś czasu odtwarza 3 marca 2026 w Nowym Jorku. `make dashboard` ponownie wykorzystuje aktywne wydanie. Aby przeliczyć historię po zmianie reguł lub SQL, wykonaj `make test-local` i odśwież stronę.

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
