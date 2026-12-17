# aws-iot-sentinel · analiza mobilności na AWS

**Phase 1 · Project Foundation · kontrakty v1 i testy lokalne**

System przyjmuje pozycje GPS telefonów i rekonstruuje z historii w S3 ruch populacji, rutyny urządzeń i przewidywane kolejne miejsca. W demonstracji używamy syntetycznych telefonów i obserwacji w rzeczywistym układzie ulic OpenStreetMap. Przykładowy obszar to Nowy Jork. Dane OSM opisują geografię. Zachowania i relacje pochodzą z danych testowych.

![Dwie ścieżki wejścia do S3 i wspólna analiza](docs/flow.svg)

## Start lokalny

Zainstaluj Go w wersji z [go.mod](go.mod), Terraform w wersji z [.terraform-version](.terraform-version) i GNU Make. W katalogu głównym uruchom kolejno

```sh
make bootstrap
make test
make test-infra
```

Pierwsze polecenie pobiera dostawcę Terraform. Testy działają bez konta AWS, Dockera i emulatora. Na platformie z obsługą detektora wyścigów uruchom też `make test-race`.

Obecnie można sprawdzić [kontrakty v1](docs/data.md), odczyt przykładowego NDJSON i plan dev z atrapą AWS. Root Terraform nie definiuje jeszcze zasobów. Następna faza obejmie zapis Clean do Parquet.

## Go i Terraform od pierwszego etapu

Pierwszy przekrój uruchamiamy lokalnie na plikach bez konta AWS. Te same zadania Go wdrażamy jako obraz kontenera w AWS Batch na Fargate. Zapytania SQL sprawdzamy lokalnie w Trino i na AWS w Athenie. Terraform definiuje środowiska i integracje. Opcjonalna warstwa [AWS Emulator](docs/testing.md#aws-emulator) pozwoli sprawdzić produkcyjny adapter S3 przez AWS SDK for Go v2.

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
