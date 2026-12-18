# Symulacja populacji Manhattanu

Generator Go działa lokalnie i nie inicjuje AWS. Katalog wyjściowy musi być nowy. Do odtworzenia [przebiegu z Trino](testing.md#zintegrowane-wydanie-lokalne) potrzebny jest działający Docker. Z katalogu głównego repozytorium wykonaj

```sh
mkdir -p out
go run ./cmd/seed -days 90 -output out/lake
bash tests/local/run.sh out/lake
make dashboard
```

Ten wariant daje 100 osób od 5 stycznia do 4 kwietnia 2026 włącznie, z przejściem na czas letni. Zajmuje około 1,4 GiB w samym Raw. Zachowaj kilka GiB na Parquet, Trino, eksport i pliki tymczasowe. Cały okres wybierzesz w kalendarzu przez **Całe wydanie**. Wyszukiwarka osób obsługuje też kraj, zajęcie i identyfikator właściciela. W profilu można przejść do drugiego telefonu.

## Rozmiar i jakość

| `-preset` | Osoby | Dni lokalne | Domyślnie wymaga `-allow-large` |
|---|---:|---:|---|
| development | 100 | 7 | nie |
| demo | 1 000 | 30 | tak |
| showcase | 10 000 | 90 | tak |
| stress | 100 000 | 7 | tak |

Domyślny preset to development. Parametry `-people`, `-days` (1–366), `-start`, `-seed`, `-scope manhattan|midtown` i `-seconds` (1–3600) zmieniają przebieg. Przy 10 000 osób lub ponad 40 mln nominalnych próbek wymagane jest jawne potwierdzenie. Liczba rzeczywistych rekordów zależy również od dodatkowych telefonów i ruchu. Przy domyślnej częstotliwości showcase może przekroczyć 130 GiB Raw. Nie uruchamiaj go bez sprawdzenia miejsca.

Generator przechowuje graf, stan populacji, deskryptory obiektów i dwa bufory po około 64 MiB. Zapisuje kolejne obiekty co kwadrans lub po wypełnieniu bufora. Duże presety służą do obciążania wejścia. Lokalne features przechowuje ślady w pamięci, publikacja v3 i API wczytują historię, a liczba par rośnie kwadratowo. Manifest wejścia Clean ma limit 16 MiB. Dla większych zbiorów potrzebny jest osobny pomiar zasobów i podział przetwarzania. Nie zakładaj, że duży eksport zmieści się na laptopie.

`-noise` określa odchylenie GPS w metrach, z rzadszymi błędami o siedmiokrotnie większej skali. `-spread` zmienia częstotliwość między urządzeniami, `-jitter` zmienia odstępy. W ruchu bazowy odstęp wynosi najwyżej 30 s. `-missing`, `-duplicate`, `-disorder` i `-delay` określają prawdopodobieństwa utraty, kopii, wstrzymania do następnej próbki w partii i dostawy 3 h później. `-outage` określa dzienne ryzyko wyłączenia telefonu na 30–239 min. Długie odstępy ograniczają dostępność klasyfikacji, bliskości POI i prognoz. Siedem dni nie daje pełnego okna walidacji.

## Granice systemu

Dane pochodzą z fikcyjnego modelu scenariuszowego. Nie są estymacją demografii Nowego Jorku. [Lokalny wycinek OSM](../testdata/nyc/README.md) obejmuje część wyspy w zakresie szerokości 40.714–40.796. Generator łączy przecięcia uproszczonych ulic, wybiera spójną sieć przy Grand Central i dopasowuje do niej mieszkania oraz cele. Trasy nie uwzględniają różnych poziomów skrzyżowań ani przepisów ruchu. Pogoda, zmiany pracy, rotacja zmian, pobyty turystów, wyjścia wieczorne i zgromadzenia są syntetyczne. Plan dnia nie opuszcza generatora.

Raw zawiera pięciopolową telemetrię v1 i rejestr `raw/entities/v1/devices.json`. Przykład rejestru

```json
[{"ID":"p001","Owner":{"id":"s000001","firstName":"Mira","lastName":"Vale","age":32,"nationality":"PL","occupation":"office"}}]
```

Niepowtarzalny klucz osoby to `Owner.id`. Ten sam właściciel może mieć kilka telefonów z identycznymi danymi rejestrowymi. W `control/nyc/` znajdują się wyłącznie deskryptory wejścia workera. Opcjonalne `entities_sha256` w manifeście v1 wiąże rejestr z partią. Starsze manifesty bez tego pola działają bez rejestru. Starsze dekodery rygorystyczne wymagają aktualizacji przed przyjęciem nowego pola. Clean sprawdza skrót, spójność właścicieli i przypisania telemetrii. Publikacja sprawdza źródło ponownie i dołącza zweryfikowany katalog do chronionego skrótem wycinka populacji v3. API udostępnia profile telefonów z obserwacjami. Nie wstawia relacji z symulatora.

Dla innego ziarna lub parametrów ustaw przed odtworzeniem i uruchomieniem API `export SENTINEL_SYNTHETIC_SHA256=...` ze skrótem wypisanym przez własny generator. Nie ufaj wartości odczytanej z obcego wydania. Standardowy przebieg 90-dniowy i starszy przykład regresyjny mają przypięte skróty w kodzie. Bez zgodności skrótu publikacja ogranicza się do agregatów i skrypt nie przełącza dashboardu. `make test-local` bez ścieżki zachowuje starszy scenariusz regresyjny.

Przy ponowieniu użyj świeżego katalogu z samym Raw i dwoma deskryptorami. Zatwierdzonych kluczy nie można nadpisywać. Skrypt zachowuje jezioro, przenosi zweryfikowane wydanie do `out/releases/` i atomowo zmienia `out/active`. Odbiór S3, Glue, Athena, Batch i Step Functions wymaga oddzielnego dev.
