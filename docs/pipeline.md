# Od telefonu lub zestawu testowego do S3 Clean

[Architektura](architecture.md) · [Schemat](data.md) · [Obliczenia](processing.md)

## 1. Telefon → MQTT

Docelowy temat to `phones/p017/positions`. Jeden komunikat zawiera jeden pomiar. Proponujemy zachować deklarowaną dokładność odbiornika. Telefon nie wysyła identyfikatora eksperymentu, nazwy miejsca, aktywności, trasy ani etykiety osoby.

```json
{
  "phone_id": "p017",
  "measured_ms": 1772452800000,
  "lat_deg": 40.75036,
  "lon_deg": -73.99,
  "accuracy_m": 10.0
}
```

Współrzędne są przykładowymi punktami na rzeczywistej mapie Nowego Jorku. Nie są historią konkretnego mieszkańca. Czas oznacza 2 marca 2026 o 07:00 lokalnie, czyli 12:00 UTC.

```text
telefon pobiera odczyt i zachowuje jego czas przy ponowieniu dostawy
IoT Core sprawdza uprawnienie do publikacji na własnym temacie
reguła dopuszcza pomiar z identyfikatorem zgodnym z tematem
przekazuje JSON do Firehose z jednym separatorem LF
Firehose scala rekordy w obiekty S3 Raw
```

## 2. Punkt wejścia demonstracji

Poniższy plik można przygotować bez AWS IoT Core i Firehose. Ten sam kształt rekordów obowiązuje w obu źródłach. Kodowanie UTF-8, jeden obiekt na linię, także ostatnia linia zakończona LF. b29a to nazwa przykładowego pliku testowego.

```ndjson
{"phone_id":"p017","measured_ms":1772452770000,"lat_deg":40.750018,"lon_deg":-73.989971,"accuracy_m":10.0}
{"phone_id":"p017","measured_ms":1772452785000,"lat_deg":40.75,"lon_deg":-73.99,"accuracy_m":10.0}
{"phone_id":"p017","measured_ms":1772452800000,"lat_deg":40.75036,"lon_deg":-73.99,"accuracy_m":10.0}
```

Przykład manifestu `control/r01/input.json` dla testu formatu. Pełne demo obejmuje wiele obiektów. Oczekiwane liczności dotyczą wyłącznie kontrolowanych danych testowych.

```json
{
  "schema_version": 1, "run_id": "r01", "source": "fixture",
  "timezone": "America/New_York",
  "objects": [
    {"key": "raw/positions/v1/ingest_date=2026-03-03/b29a.ndjson",
     "available_ms": 1772521200000, "sha256": "c57744ccc92de9b976e5f5abce177d796c3e518ac73e6f8705b6d9f657f0c040"}
  ],
  "expected": [{"phone_id": "p017", "unique_positions": 3}]
}
```

Dla gotowych danych available_ms określa symulowany moment widoczności obiektu. Pomiary dostarczone po czasie umieszczamy w oddzielnym pliku. Dla strumienia MQTT wykorzystujemy moment zapisu obiektu do S3. Dwa źródła mają odrębne lokalizacje Raw i oddzielne manifesty. Ścieżka w przykładzie jest względna wobec właściwego bucketu.

## 3. Kontrola wejścia i konwersja

Ten sam przypadek użycia Go działa na plikach lokalnych i jako zadanie clean w AWS Batch. Pseudokod rozdziela normalizację w Go od raportowania SQL. [Zasady implementacji](engineering.md).

```text
zamroź listę niezmiennych kluczy obiektów dla run_id
otwórz strumienie Raw z listy kluczy przez adapter plików lub S3
dołącz available_ms według ścieżki obiektu
sprawdź JSON, typy, kompletność pięciu pól, zakres GPS, promień i czas
dla klucza (run_id, phone_id, measured_ms):
    jeśli różnią się współrzędne lub dokładność, zatrzymaj publikację jako CONFLICT
    identyczne pomiary zastąp jednym o najwcześniejszej dostępności
jeśli istnieją oczekiwania testowe, porównaj je z wynikiem
jeśli plik jest uszkodzony lub niepoprawny, zgłoś INVALID
jeśli brakuje oczekiwanych rekordów, zgłoś INCOMPLETE
dla telefonu posortowanego po measured_ms:
    event_date ← data UTC pomiaru
    gap_s ← różnica od poprzedniego pomiaru w sekundach lub null
    przelicz WGS84 na lokalne metry względem początku analizy
    quality_flag ← LOW_ACCURACY dla accuracy_m > 30, w pozostałych przypadkach OK
zapisz clean.positions w nowej lokalizacji wydania
zwróć manifest Clean z raportem i listą partycji
na AWS zarejestruj partycje zatwierdzonego etapu w Glue
w osobnym kroku SQL grupuj po telefonie i minucie UTC, policz clean.reporting
```

Przykładowy wynik ostatniego wiersza w Parquet przedstawiony jako JSON. Odległość od początku lokalnego układu jest zaokrąglona.

```json
{
  "run_id": "r01", "release_id": "v01", "event_date": "2026-03-02",
  "phone_id": "p017", "measured_ms": 1772452800000,
  "lat_deg": 40.75036, "lon_deg": -73.99, "accuracy_m": 10.0,
  "available_ms": 1772521200000, "x_m": 0.0, "y_m": 40.0,
  "gap_s": 15.0, "quality_flag": "OK"
}
```

Minuta bez odczytów ma reports = 0 i średnią null. Po wyborze danych dostępnych na daną chwilę ponownie obliczamy odstępy. Test wejścia MQTT porównuje pięć pól po deduplikacji. Rzeczywista dostępność pliku może się różnić od czasu symulowanego w zestawie testowym.

## 4. Manifest etapu Clean

W fazie 2 [opis zadania](../testdata/control/r01/duplicate-job.json) łączy manifest Raw z identyfikatorami wydania i próby, zakresem dni i [wersją parametrów](../configs/clean.go). Worker przyjmuje wyłącznie pomiary w przedziale od lokalnej północy `from_local_date` do lokalnej północy `until_local_date` z wyłączeniem końca. Dostawa może nastąpić później. Limitem dla każdego pliku sterującego na wejściu jest 16 MiB.

[Kontrakt v1](../contracts/v1/clean.go) określa format zadania, pomiaru Parquet, raportu i kwarantanny. Poniżej przykład raportu `control/r01/duplicate/clean.json`. Skrót wejścia dotyczy bajtów manifestu Raw, a skrót partycji obejmuje gotowy plik Parquet. Zmiana kolejności obiektów może zmienić skrót manifestu przy takich samych obserwacjach.

```json
{
  "schema_version": 1, "run_id": "r01", "release_id": "duplicate", "attempt_id": "a01",
  "input_manifest": "control/r01/duplicate.json", "rules_version": "baseline-01",
  "from_local_date": "2026-03-02", "until_local_date": "2026-03-03",
  "input_sha256": "d692ee570bad53e21aa87fa708730e546a652dcf14382424f069150fd45bea36",
  "raw_rows": 4, "clean_rows": 3, "duplicates": 1, "low_accuracy": 0,
  "partitions": [{
    "event_date": "2026-03-02",
    "key": "clean/positions/v1/run_id=r01/release_id=duplicate/attempt_id=a01/event_date=2026-03-02/part-00000.parquet",
    "rows": 3,
    "sha256": "f84f51ad73995aa9eb4ca7748603569f85120569e73180dc64bce0544b768a8b"
  }]
}
```

Konsument czyta wyłącznie pliki wskazane w zatwierdzonym manifeście etapu. Worker zapisuje go po sprawdzeniu sum wejściowych, bilansu `raw_rows = clean_rows + duplicates` i oczekiwań. Nieudana próba może zostawić pliki w swoim prefiksie. Wznowienie korzysta z nowego `attempt_id`. Pełna publikacja wydania i przełączenie aktywnego wskaźnika pozostają zadaniami późniejszych faz.

Przy pierwszym konflikcie worker zatrzymuje przetwarzanie. W przykładzie `control/r01/conflict/a01/quarantine.json` pole `records` zawiera `[{"object_index":0,"line":3},{"object_index":1,"line":1}]`. Indeksy obiektów liczymy od zera w manifeście wskazanym przez `input_sha256`, a numery wierszy od jednego. Surowe pozycje pozostają w Raw. Niezgodny schemat, zakres lub suma wejścia daje INVALID, a niezgodność oczekiwanej liczby pomiarów daje INCOMPLETE. Każdy z tych błędów blokuje zatwierdzenie.

### Rejestracja zatwierdzonej próby w Glue

W trybie S3 parametry `-database` i `-table` włączają rejestrację. Po utworzeniu manifestu worker pobiera opis tabeli Glue i [tworzy partycje](https://docs.aws.amazon.com/glue/latest/webapi/API_CreatePartition.html) z lokalizacjami katalogów wskazanej próby. Klucze w katalogu to kolejno `run_id`, `release_id` i `event_date`. Nie skanuj całego prefiksu Clean, bo może zawierać porzucone próby.

Zapis manifestu i rejestracja w Glue są oddzielnymi operacjami. Błąd katalogu kończy zadanie błędem i blokuje przejście do Atheny. Po usunięciu przyczyny ponów tę samą komendę z `-register-only`. Worker sprawdza zgodność zlecenia i SHA-256 manifestu wejścia, po czym ponawia wyłącznie rejestrację. Istniejącą partycję akceptuje przy identycznej lokalizacji. Inna lokalizacja wymaga wyjaśnienia konfliktu.
