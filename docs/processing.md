# 2 · Od pomiarów do profilu telefonu

[Wejście i dostawa](pipeline.md) · [Metody](analysis.md) · [Dalej — publikacja i testy](publication.md)

Przykład kontynuuje historię p017 z 2 marca 2026. **Trzy wiersze z partii b29a pokazują granicę postoju.** Do wykrycia jego długości, potwierdzenia wyjścia i obliczenia profilu używamy również innych partii. Poniższe wyniki to przykłady kontraktu, bez pomiarów skuteczności.

Sekcje 2.2–2.4 opisują wspólne pakiety Go dla lokalnego workera i AWS Batch. Sekcja 2.5 opisuje [wspólne zapytania SQL](engineering.md). Pętla dobowa określa semantykę odcięć. Nie wymaga osobnego uruchomienia kontenera dla każdego dnia.

## 2.1 · Co wolno zobaczyć danego dnia

Wejście zadania to wskazanie wydania i zakres dat. Koniec zakresu jest wyłączny. Wszystkie progi w tym dokumencie są kandydatami do walidacji.

```json
{
  "run_id": "r01", "release_id": "v01", "rules_version": "baseline-01",
  "from_local_date": "2026-03-02", "until_local_date": "2026-03-03",
  "timezone": "America/New_York", "as_of_ms": 1772521200000,
  "state_in": "control/r01/v01/state/2026-03-01/",
  "parameters": {
    "max_gap_s": 180, "max_accuracy_m": 30, "min_stop_s": 300,
    "stop_radius_m": 35, "place_radius_m": 50, "min_place_days": 3,
    "profile_days": 28, "recent_days": 7
  }
}
```

```text
dla dnia D w kolejności kalendarzowej:
    koniec ← lokalna północ rozpoczynająca D+1
    odcięcie ← zamknięcie o 02:00 dnia D+1
    wybierz partycje UTC przecinające lokalny zakres obliczeń
    filtruj measured_ms < koniec oraz available_ms <= odcięcie
    sprawdź, czy nowo dostępne pomiary zmieniają wcześniejszą dobę
    jeśli tak: cofnij stan do dnia przed najwcześniejszą zmianą i odtwórz zależne dni
    odtwórz otwarte wizyty i podróże z poprzedniego stanu
    przekaż detektorom wyłącznie pięć pól pomiarowych i stan z wcześniejszych pomiarów
    worker Go zapisuje cechy do końca D
    zapytania SQL obliczają agregaty i hipotezy z zapisanych cech
    zapisz stan końcowy, wersję danych i odcięcie
```

Dla 2 marca zakres doby nowojorskiej to [2 marca 05:00 UTC, 3 marca 05:00 UTC). Potrzebne są dwie partycje UTC. Dzień kończy się dwie godziny przed chwilą dostępności b29a. Wcześniejszy stan zachowuje m.in. początek wizyty z 1 marca. Poprawiona wersja wcześniejszego dnia nie zastępuje jego pierwotnego wyniku w teście chronologicznym.

## 2.2 · Go w AWS Batch — wizyty i miejsca

**Wejście** stan telefonu oraz obserwacje posortowane po measured_ms w obrębie phone_id. **Wyjście** features.visits, features.places i stan dobowy. Wiele urządzeń można przetwarzać równolegle. Kolejność próbek jednego telefonu ma znaczenie.

```text
przelicz GPS na lokalne metry i odrzuć z detekcji promienie powyżej 30 m
dla każdej kolejnej próbki:
    jeśli odstęp od poprzedniej wiarygodnej próbki przekracza 180 s:
        zakończ poprzedni fragment na ostatnim wiarygodnym punkcie
        oznacz lukę i zacznij zbierać nowy fragment
    w ruchu szukaj okna >= 300 s z p90 odległości od mediany <= 35 m
    po wykryciu postoju zapamiętaj początek okna i jego środek
    gdy punkt wypada poza 35 m, zapamiętaj czas pierwszego wyjścia
    jeśli urządzenie wraca przed upływem 300 s, anuluj kandydata na wyjście
    jeśli pozostaje poza strefą przez 300 s bez luki:
        zamknij wizytę w chwili pierwszego wyjścia
        przekaż zachowane próbki od tej chwili do detektora podróży
na końcu dnia zachowaj otwarte okno i ewentualne niepotwierdzone wyjście
```

Pokrycie to udział minut wizyty z wiarygodną próbką. Krótkie wyjścia pomijane przez regułę 5 minut to znane ograniczenie. Przy długiej luce nie potwierdzamy dokładnej godziny wyjścia. Zapisujemy przedział od ostatniego punktu w strefie do pierwszego poza nią.

```text
dla zakończonej wizyty:
    znajdź najbliższy środek tego telefonu w promieniu 50 m
    jeśli brak dopasowania, utwórz tymczasową grupę
    zaktualizuj medianę środków wizyt i zbiór dni z wizytami
    po trzech różnych dniach uznaj miejsce za powtarzalne
    zachowaj identyfikator grupy, a poprzednie migawki pozostaw bez zmian
```

Przykład wizyty trwającej 10 godzin. Punkt o 07:00 jest już 40,0 m od środka. Kolejne 5 minut potwierdza wyjście. W materiale dowodowym można więc wskazać zarówno chwilę wyjścia, jak i późniejszą chwilę potwierdzenia.

```json
{
  "visit_id": "V901", "phone_id": "p017", "place_id": "M3",
  "start_ms": 1772416800000, "end_ms": 1772452800000, "is_open": false,
  "x_m": 0.0, "y_m": 0.0, "radius_p90_m": 15.2, "coverage": 0.98
}
```

### Pierwsza implementacja wizyt i miejsc

[VisitJob](../internal/jobs/visits.go) przyjmuje klucz manifestu Clean, datę lokalną, źródło danych oraz [parametry baseline-01](../configs/mobility.go). Odtwarza jedną migawkę z dostępnej historii wydania. Czyta w kolejności UTC wyłącznie partycje wskazane przez manifest, do ostatniej daty UTC przecinającej wybrany dzień. Sprawdza SHA-256, liczbę wierszy i schemat przed detekcją. Każdą partycję pobiera do osobnego pliku tymczasowego na czas odczytu porcjami. Błąd blokuje zwrócenie całej migawki.

[Detektor Go](../internal/mobility/visits.go) utrzymuje odrębny stan dla każdego telefonu. Używa współrzędnych w metrach obliczonych przez Clean. Odstępy liczy ponownie po filtrze dostępności i dokładności, bo niewidoczna próbka nie może skracać luki. W pierwszej wersji dokładność działa jako próg dopuszczenia. Każdy dopuszczony pomiar ma równą wagę. W najkrótszym końcowym oknie obejmującym co najmniej 300 s środek wyznaczają mediany x i y. Promień p90 to odległość o pozycji ⌈0,9 × n⌉ w uporządkowanym zbiorze. Środek i rozrzut okna zostają przy wizycie.

Identyfikator wizyty wynika z telefonu i początku postoju. Otwarta wizyta ma pusty koniec oraz miejsce. Pokrycie liczymy po minutach przecinających przedział wizyty, dla otwartej do ostatniej wiarygodnej próbki włącznie. Przy luce zachowujemy koniec obserwowanego fragmentu oraz osobną informację o niepewności wyjścia. Po potwierdzeniu wyjścia sprawdzamy, czy próbki z okresu potwierdzenia rozpoczynają kolejny postój.

[Grupy miejsc](../internal/mobility/places.go) powstają z zamkniętych wizyt. Przy równej odległości wybieramy starszą grupę. Każda wizyta wnosi jeden środek do mediany. Liczymy różne daty lokalne przecinające przedział pobytu z wyłączeniem jego końca. Powtarzalność wynika z liczby dni, więc przekroczenie progu zachowuje identyfikator miejsca. [Typy Parquet v1](../contracts/v1/visits.go) realizują istniejące definicje `features.visits` i `features.places`.

Migawka jest obecnie wynikiem w pamięci. [Test](testing.md#wizyty-i-miejsca) sprawdza też zapis i odczyt obu tabel Parquet. Pełny etap features będzie potrzebował trwałego stanu i obsługi korekt, żeby przy kolejnych odcięciach uniknąć wielokrotnego odczytu całej historii.

## 2.3 · Go w AWS Batch — przejazd i wariant trasy

**Wejście** kolejne wizyty i punkty pomiędzy nimi. **Wyjście** features.trips i features.routes. M3 i M8 są na tym etapie wyłącznie grupami wizyt.

```text
dla dwóch kolejnych wizyt A i B:
    jeśli A jest otwarta lub brak początku B: zachowaj stan i czekaj
    wytnij ślad [A.end_ms, B.start_ms)
    policz pokrycie minut i długość wiarygodnych odcinków
    jeśli pokrycie < 0,8 lub luka > 180 s: zapisz podróż z route_id = null
    inaczej próbkuj polilinię co 50 m
    porównaj z wariantami tej samej uporządkowanej pary miejsc
    ogranicz kandydatów do tras ze wspólnymi komórkami
    wybierz najmniejszą dyskretną odległość Frécheta
    jeśli brak kandydata w granicy 100 m: utwórz nowy wariant
    zapisz podróż i zaktualizuj reprezentanta oraz licznik dni
```

```json
{
  "trip_id": "T901", "phone_id": "p017",
  "from_visit_id": "V901", "to_visit_id": "V902",
  "start_ms": 1772452800000, "end_ms": 1772454600000,
  "distance_m": 6410.0, "coverage": 0.9667, "route_id": "R2"
}
```

W MVP wykryta wizyta oznacza postój GPS. Oczekiwanie na przesiadkę może rozdzielić przejazd na dwa odcinki. Bez dodatkowych dowodów cel postoju pozostaje nieznany.

Pobyt V902 zaczyna się o 07:30 w M8. Dla pary M3 → M8 wariant R2 ma przykładowo 12 z 16 sklasyfikowanych podróży, czyli 75%. Dwie dodatkowe podróże bez przypisania trasy pokazujemy oddzielnie. Droga powrotna jest inną parą kierunkową.

## 2.4 · Go w AWS Batch — epizody par

**Wejście** wspólna oś czasu dla wielu telefonów. **Wyjście** features.encounters i agregaty features.pair_day. Identyfikatory porządkujemy leksykograficznie, by nie liczyć pary dwukrotnie.

```text
dla każdego kroku 15 s:
    użyj pomiaru lub interpolacji w luce <= 45 s bez ekstrapolacji
    przypisz pozycje do komórek 50 m
    dla każdej pozycji sprawdź własną i osiem sąsiednich komórek
    zachowaj raz każdy klucz (phone_a, phone_b, czas)
    policz odległość, liczbę sąsiadów i wspólne pokrycie
dla kolejnych minut pary:
    mniej niż 3 wspólne pozycje → unknown
    przy ruchu obu telefonów sprawdź medianę odległości <= 35 m,
        różnicę kierunku <= 35 stopni i prędkości <= 1,2 m/s
    przy postoju obu sprawdź nakładanie wizyt i odległość środków <= 35 m
    scal co najmniej dwie kolejne zgodne minuty tego samego rodzaju
    przerwij epizod przy unknown lub niezgodności
```

```json
{
  "encounter_id": "E44", "phone_a": "p017", "phone_b": "p042",
  "start_ms": 1772453400000, "end_ms": 1772453880000,
  "kind": "moving", "median_distance_m": 12.4, "crowd_p50": 18,
  "coverage": 0.9375
}
```

Przez 8 minut para miała 30 z 32 wspólnych pozycji. Mediana 18 innych obserwowanych telefonów to przykład testu dużej grupy. Tło spoza zbioru obserwacji nie wchodzi do tego licznika. Niska wartość przy 100 urządzeniach nie wyklucza tłumu. Do both_observed_s wchodzą również okresy, w których oba telefony były obserwowane daleko od siebie. Liczymy je z przecięcia przedziałów dostępności. Powtarzalność oceniamy na tle [przetasowanych dni](analysis.md).

## 2.5 · Athena — agregaty dobowe i profil

**Wejście** wizyty, podróże i epizody z dostępnej historii. **Wyjście** dzienne tabele cech, profiles.daily, profiles.rhythm, profiles.claims i profiles.evidence.

```text
przetnij każdą wizytę z lokalnymi dobami, których dotyka
sumuj czas części wspólnych według telefonu, miejsca i dnia
licz przyjazd tylko w dniu rozpoczęcia, wyjście tylko w dniu zakończenia
dla otwartej wizyty ogranicz czas do ostatniej obserwacji
dla pary i dnia zsumuj unię okresów ruchu i postoju
dla dojazdów policz liczebność wariantów i rozkład czasu przejazdu
dla każdego dnia profilu wybierz ostatnie 28 lokalnych dni, łącznie z tym dniem
```

Z V901 do 1 marca trafia 10 800 s, do 2 marca 25 200 s. W drugim dniu jest jedno wyjście i zero przyjazdów z tej wizyty. Razem nadal 36 000 s. Liczba sekund faktycznie obserwowanych jest osobną miarą.

### Przykład policzalnego rankingu domu

Propozycja pierwszej reguły. Dzień kwalifikuje się przy pokryciu co najmniej 75% minut lokalnej doby. W każdym kwalifikującym się dniu zliczamy po jednym głosie na cechę i miejsce. Brak rozstrzygającej obserwacji nie daje głosu.

| Cecha M3 | Definicja | Głosy w 23 dniach |
|---|---|---:|
| Powrót | Przyjazd po co najmniej 4 h poza miejscem | 19 |
| Długi pobyt | Co najmniej 6 h łącznego pobytu w dobie | 21 |
| Początek podróży | Pierwsza podróż po długim postoju rozpoczęła się tutaj | 17 |

Wynik M3 wynosi (19 + 21 + 17) / (3 × 23) = **0,8261**. support_days to liczba dni z powrotem. Nie sumujemy jej z pozostałymi głosami. Ranking nie jest skalibrowanym prawdopodobieństwem.

```text
jeśli mniej niż 7 kwalifikujących się dni: insufficient_data
jeśli lider ma wynik < 0,60 lub przewagę < 0,15: ambiguous
jeśli nowy lider różni się od stabilnego w oknie poprzednich 28 dni:
    wymagaj >= 5 kwalifikujących się dni w ostatnich 7 dniach
    oznacz possible_change i czekaj na potwierdzenie w kolejnym tygodniu
w przeciwnym razie: stable
```

```json
{
  "claim_id": "C17", "phone_id": "p017", "as_of_date": "2026-03-02",
  "kind": "home", "candidate_id": "M3",
  "window_start": "2026-02-03", "window_end": "2026-03-03",
  "support_days": 19, "eligible_days": 23, "score": 0.8261,
  "status": "stable", "reason": "repeated_returns_and_long_stays"
}
```

Przykład jednego wiersza dowodowego. Dla V901 przypisujemy głos za długi pobyt 2 marca. W razie kilku wizyt składających się na jeden głos przypisujemy go raz do agregatu dnia. contribution oznacza wkład w wynik przed zaokrągleniem. Dowód przeciwny może mieć wkład 0 i służyć wyjaśnieniu słabszego wyniku.

```json
{
  "claim_id": "C17", "source_table": "features.visits", "source_id": "V901",
  "direction": "supports", "contribution": 0.01449275,
  "feature": "long_stay", "local_date": "2026-03-02"
}
```

### Pozostałe profile

| Wynik | Wejście i sposób wyliczenia | Kiedy wstrzymać wniosek |
|---|---|---|
| Praca | Dla miejsc poza domem policz udział dni z pobytem 4–12 h, regularnym początkiem zmiany i przejazdem z domu. Uśrednij trzy udziały. Sprawdź również zmiany przez północ. | Brak odrębnego miejsca, zbyt mało dni lub zbliżeni kandydaci |
| Rytm wyjść | Dla każdego typu dnia zbierz pierwsze potwierdzone wyjścia po długim pobycie w domu. Przesuń minuty względem kotwicy rytmu i policz p10, medianę i p90. | Nieustalony dom lub mniej niż 5 pełnych obserwacji w grupie |
| Krótkie wizyty | Zlicz wizyty 5–60 min po pracy lub w weekendy według odrębnych dni. W wariancie z mapą sprawdź przecięcie z obrysem lokalu. | Wiele możliwych lokali lub brak mapy wyklucza przypisanie kategorii sklepu |
| Współobecność | Pokaż liczbę tygodni i dni, współobecność na godzinę wspólnych obserwacji oraz zmianę wyniku po wyłączeniu zatłoczonych epizodów. | Zerowe wspólne pokrycie oznacza null. Przy małej próbie pokaż epizody bez oceny powtarzalności. |

[Dalej — od profilu C17 do punktów GPS w dashboardzie](publication.md)

## Lokalny przebieg fazy 4

[FeaturesJob](../internal/jobs/features.go) łączy wizyty, przejazdy, warianty i epizody we wspólnym kodzie Go. Korzysta z tych samych interfejsów co Clean. Dla każdej uporządkowanej pary miejsc porównuje linie co 50 m dyskretną odległością Frécheta. Ogranicza kandydatów odległością końców i zachowuje pierwszy reprezentatywny przejazd wariantu. Współobecność korzysta z siatki 50 m i interpolacji do 45 s. Próbki potrzebne do porównania urządzeń mieszczą się obecnie w pamięci. Przed zwiększeniem skali trzeba zmierzyć szczyt pamięci i wprowadzić przetwarzanie w mniejszych oknach z zachowaniem stanu.

[Zapytania](../analytics/sql/) pracują na jednym wydaniu. Lokalna otoczka tworzy w Trino osobny katalog Hive z Parquet i zapisuje wyniki techniczne w JSONL. W AWS odpowiednia otoczka musi wskazywać widoki ograniczone do wydania w Glue. Nie przenosimy algorytmów SQL do Go. Chwila decyzji uwzględnia dostępność wcześniej zaobserwowanego prefiksu. Za dostępny historyczny cel uznajemy miejsce przypisane po zamknięciu jego wizyty. To konserwatywny wariant prognozy. Model otrzymuje wyłącznie wcześniej rozpoznane cele, a ocena korzysta z następnej rozpoznanej wizyty. Zestaw demonstracyjny używa uporządkowanych dostaw. Obsługa korekt w kolejnych wydaniach pozostaje otwarta.

[Próbka lokalna](../internal/demo/fixture.go) obejmuje 26 telefonów i 30 dni od 2 lutego 2026 w Nowym Jorku. Ziarno 42, pomiary co 15 s w ruchu i co 30 s na postoju, dostawy co pięć minut. To mniejszy scenariusz do testowania całej ścieżki. Raport obejmuje ostatnich siedem dni. Wyniki na powtarzalnych trasach testowych nie mierzą trafności dla rzeczywistej populacji. Geometria pochodzi z [lokalnego wyciągu OSM](../testdata/nyc/README.md).
