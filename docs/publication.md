# 3 · Publikacja, odtwarzanie i testy

[Od pomiaru do profilu](processing.md) · [Eksperyment](demo.md) · [Projekt](../README.md)

## 3.1 · Sterowanie wykonaniem

Wejście Step Functions Standard wskazuje istniejący deskryptor Clean v1 w S3. Przykład przeliczenia historycznego

```json
{"job":"control/r01/duplicate-job.json","activate":false,"expected":""}
```

[Przebieg i aktywacja warunkowa](aws-refactor.md) oraz [definicja Standard](../infra/modules/workflow/main.tf) opisują uruchomienie. Lambda przygotowuje plan, Batch przetwarza Clean i features. Athena materializuje zapytania po kolei. Eksport Batch wywołuje wspólny Publisher i sprawdza wyniki przed aktywacją przez Lambdę. Ewaluacja z truth pozostaje oddzielna. Lokalne pliki są względne wobec katalogu jeziora. W AWS przed published/ znajduje się work/ i identyfikator wykonania.

Każdy krok przekazuje dalej status, identyfikator wykonania i lokalizację wyniku. Nie umieszczamy pełnych szeregów w stanie orkiestracji. Nieudana próba a01 nie może zostawić wierszy w lokalizacji odczytywanej przez a02. Partycje tabel wskazują tylko zaakceptowaną próbę. Błąd ewaluacji oznacza brak nowego raportu jakości, bez zmiany profilu.

## 3.2 · Odczyt dashboardu

Wariant z lokalnym wyciągiem OSM i atrybucją otwiera published/r01/v01/manifest.json. Poniżej fragment indeksu dla jednego dnia i telefonu. Ścieżki są względne wobec manifestu. Pliki GPS obejmują doby UTC.

```json
{
  "schema_version": 3, "run_id": "r01", "release_id": "v01",
  "rules_version": "baseline-01", "timezone": "America/New_York",
  "basemap": "district.geojson",
  "attribution": "© OpenStreetMap contributors",
  "population": "population/hourly.json",
  "predictions": "predictions/index.json",
  "days": [{
    "local_date": "2026-03-02", "as_of_ms": 1772521200000,
    "city": "city/2026-03-02.json",
    "phones": [{
      "phone_id": "p017",
      "profile": "profiles/2026-03-02/p017.json",
      "events": "events/2026-03-02/p017.json",
      "gps_days": [
        {"start_ms": 1772409600000, "path": "gps/p017/2026-03-02.json"},
        {"start_ms": 1772496000000, "path": "gps/p017/2026-03-03.json"}
      ]
    }]
  }]
}
```

Przykład profilu. Wartość 0,8261 wyświetlamy jako wynik rankingu. Obok niej pokazujemy drugi wynik, liczbę dostępnych dni i zakres historii. Czas wyjścia pochodzi z rozkładu dla porównywalnych dni. Wartość dla pojedynczej daty pochodzi z konkretnej wizyty.

```json
{
  "run_id": "r01", "release_id": "v01", "phone_id": "p017",
  "as_of_date": "2026-03-02", "as_of_ms": 1772521200000,
  "home": {
    "claim_id": "C17", "candidate_id": "M3", "status": "stable",
    "score": 0.8261, "runner_up_score": 0.42,
    "support_days": 19, "eligible_days": 23,
    "evidence_path": "evidence/C17.json"
  },
  "rhythm": {
    "event": "home_exit", "day_type": "regular_shift",
    "anchor_min": 240, "p10_min": 165, "p50_min": 180,
    "p90_min": 201, "sample_days": 16
  },
  "today": {"home_exit_ms": 1772496000000, "wake_up_ms": null},
  "route": {
    "route_id": "R2", "from_place_id": "M3", "to_place_id": "M8",
    "trips": 12, "classified_trips": 16, "unclassified_trips": 2
  },
  "encounters": ["E44"]
}
```

Kotwica 240 minut oznacza 04:00 czasu lokalnego. Dodając 165, 180 i 201 minut otrzymujemy 06:45, 07:00 i 07:21. To zakres środkowych 80% obserwacji. Brak danych o pobudce pozostaje null.

### Kliknięcie w dowód

Plik dowodów łączy klucz tabeli z przedziałem próbek potrzebnych do odtworzenia zdarzenia. W tym przykładzie obejmuje także pięć minut potwierdzenia po wyjściu. Przy końcu wyłącznym dodajemy 1 ms, żeby zachować punkt leżący dokładnie na granicy potwierdzenia.

```json
{
  "run_id": "r01", "release_id": "v01", "claim_id": "C17",
  "as_of_ms": 1772521200000,
  "items": [{
    "source_table": "features.visits", "source_id": "V901",
    "phone_id": "p017", "direction": "supports", "feature": "long_stay",
    "start_ms": 1772416800000, "end_ms": 1772496000000,
    "review_start_ms": 1772452770000, "review_end_ms": 1772453100001
  }]
}
```

Fragment godzinnego pliku z 12:00 UTC. W widoku miejsca można dodatkowo otworzyć cały okres wizyty. Kluczem powrotu do Raw jest trójka run_id, phone_id i measured_ms.

```json
{
  "run_id": "r01", "release_id": "v01", "phone_id": "p017",
  "start_ms": 1772496000000, "end_ms": 1772456400000,
  "points": [
    {"measured_ms": 1772496000000, "lat_deg": 40.75036,
     "lon_deg": -73.99, "accuracy_m": 10.0, "available_ms": 1772521200000}
  ]
}
```

```text
po wybraniu profilu i dowodu:
    sprawdź zgodność run_id oraz release_id wszystkich plików
    znajdź godziny UTC przecinające [review_start_ms, review_end_ms)
    odczytaj punkty w przedziale dostępne przy as_of_ms danego profilu
    wyświetl oryginalne próbki i koła dokładności na mapie 2D
    rysuj interpolację linią przerywaną tylko dla luk do 45 s
    nałóż obrys M3, koniec V901 i początek T901
    po włączeniu porównania wczytaj osobny manifest ewaluatora
```

W przykładzie potrzebne są pliki 11Z i 12Z. Użytkownik może przejść od profilu C17 do V901, a następnie do pozycji z 12:00 UTC bez skanowania całej tabeli w Athenie.

## 3.3 · Ewaluacja

**Wejście** identyfikator zamrożonego wydania, zakres testu i opcjonalna wersja prawdy. **Wyjście** osobny raport wyników i warstwa porównawcza mapy. Detektor nie ma dostępu do tych plików.

```text
dopasuj miejsca wywnioskowane do prawdziwych według położenia i czasu
dla każdej roli zlicz kwalifikujące się przypadki, odpowiedzi i trafienia
dla czasów porównaj wyjście z wyjściem, zachowując osobno brak odpowiedzi
dla par porównaj unię sekund wykrytego ruchu z rzeczywistym wspólnym ruchem
pogrupuj metryki według jakości GPS, interwału, tygodnia i grupy mieszkańców
```

Przykład rachunkowy dla 100 kwalifikujących się profili jednego dnia. Spośród 80 odpowiedzi trafnych było 72. Rozdzielamy trafność udzielonych odpowiedzi od odsetka całej populacji z trafnym wskazaniem.

```json
{
  "run_id": "r01", "release_id": "v01", "metric": "home_within_50m",
  "local_date": "2026-04-20", "eligible": 100, "answered": 80,
  "correct": 72, "abstained": 20, "coverage": 0.8,
  "accuracy_when_answered": 0.9, "correct_over_eligible": 0.72
}
```

## 3.4 · Przypadki odbioru przed wdrożeniem

| Bodziec | Oczekiwany wynik |
|---|---|
| Powtórzenie jednego z trzech wierszy b29a | 4 w Raw, 3 w Clean, 1 identyczny duplikat |
| Ten sam klucz z inną długością geograficzną | CONFLICT, brak nowego wydania |
| Przychodzą tylko dwa z trzech pomiarów | Ponowienie kontroli, następnie INCOMPLETE po terminie |
| W teście MQTT nadawca zgłasza sukces, ale bufor jeszcze nie zapisał S3 | Brak publikacji do uzgodnienia z manifestem |
| Dwa run_id z tym samym telefonem i czasem | Dwie odrębne historie, bez deduplikacji między przebiegami |
| Pomiar z 2 marca dostępny dopiero 4 marca | Partycja 2 marca UTC, brak w profilu pierwotnym z odcięciem 3 marca, obecność w korekcie |
| Wizyta V901 przez północ | Jeden visit_id, 10 800 i 25 200 sekund pobytu w kolejnych dobach |
| Doba 8 marca 2026 w Nowym Jorku | Mianownik pełnego pokrycia wynosi 1380 minut |
| Brak wiarygodnych pozycji przez 4 minuty | Rozcięcie śladu i brak interpolacji, bez wymyślonej godziny wyjścia |
| Przeliczenie tylko do 2 marca oraz pełnych 84 dni | Pierwotne profile z 2 marca zgodne przy identycznym odcięciu i regułach |
| Usunięcie dostępu analityki do truth | Niezmienione profile i epizody |
| Próba otwarcia dowodu z v02 w profilu v01 | Odmowa połączenia wersji i widoczna informacja o błędzie |

## Pierwsze wydanie lokalne

[Publisher](../internal/release/publish.go) publikuje końcowy stan ocen miejsc oraz pełną historię symulacji. Zapisuje osobne pliki dobowe GPS w UTC dla każdego telefonu oraz pliki wizyt, przejazdów, epizodów, ocen miejsc i prognoz. Wycinki do przeglądu wyjść zawierają początek i koniec przeglądu oraz klucz wizyty. Agregaty wspierające ocenę miejsca znajdują się w `votes`. Etykiety przyszłego celu nie wchodzą do eksportu. Metryki oceny są oddzielone od rekordów decyzji.

Manifest v3 zawiera mapę SHA-256 dla każdego wycinka. [Odczyt](../internal/release/load.go) sprawdza listę referencji, zgodność wydania, czasu odcięcia, telefonu i skróty. Pomija pliki niezależnej oceny spoza manifestu. Testy obejmują awarię przed zapisem manifestu, uszkodzenie pliku i odwołanie do innej wersji. Lokalny system plików zapewnia atomową zmianę wskaźnika. W AWS potrzebujemy warunkowej zmiany wskaźnika S3, oddzielnych prefiksów prób i integracji Step Functions. Nie uruchomiono tej ścieżki.

## Dashboard i REST API

Vite przekazuje żądania do [lokalnego API Go](../cmd/dashboard-api) na 127.0.0.1:8080. API sprawdza sumy i referencje przy starcie i przypina wydanie z `out/active` do restartu. Niepełne wydanie blokuje start. Odpowiedzi mają `Cache-Control: no-store`. Błąd pobierania filtra pozostawia ostatni poprawny wynik. Podkład to [lokalny wycinek OSM](../testdata/nyc/README.md).

- `GET /api/v1/workspace` udostępnia czas, rejony i geografię. Tylko symulacja zawiera manifest i katalog postaci. [Symulacja populacji](population.md) używa rejestru Raw z przypisaniami telefonów. Wiek służy do gotowych zestawień w symulacji, a narodowość i zajęcie do wyszukiwania postaci. Starszy [scenariusz regresyjny](../internal/demo/people.go) przypisuje urządzenie `p017` Jonesowi.
- `GET /api/v1/population?region=Chelsea&movement=long` zwraca szeregi godzinowe, rozkłady, skupiska, MAE i korelację. Opcjonalne powtarzalne `cell=-1:2` ogranicza wynik do wskazanych pól. `from` i `until` to para granic godzin w ms UTC, koniec wyłączny. API wyznacza pola, skupiska, MAE i korelację w przedziale, a klient pokazuje odpowiedni fragment historii. Jawny filtr skupiska zachowuje wybrane pola przy zmianie godziny. Skład grupy może się zmienić. Samo zaznaczenie skupiska wygasa ze zmianą godziny.
- `GET /api/v1/devices/p017?from=1770008400000&until=1770094800000` pobiera historię pierwszego dnia lokalnego. Obie granice muszą wskazywać pełne godziny w wydaniu. Brak obu oznacza całe wydanie. Odpowiedź zawiera `profile`, `events`, `evidence` i `points`. Przejazdy przecinające zakres zachowują pełny czas i dystans. Próbki, okna dowodowe, czas postoju i współobecność dotyczą wyłącznie zakresu z wyłącznym końcem. Liczymy zakończone wizyty przecinające zakres. Powtarzalny przejazd wymaga wyjazdów z tej samej lokalizacji do tego samego celu w co najmniej dwóch różnych dniach lokalnych w zakresie. Hipotezy domu i pracy dotyczą wydania.
- Szczegóły i `GET /api/v1/releases/active` wymagają `-synthetic`, wersji 3 i przypiętego SHA-256 manifestu wejścia. Odczyt v1 pozostaje dostępny do weryfikacji archiwów. Aby zmienić wersję, wykonaj `make test-local` i uruchom dashboard ponownie. Pakiet aktywnego wydania pomija precyzyjne pliki GPS. Po weryfikacji startowej API odczytuje na żądanie tylko partycje telefonu przecinające zakres i ponownie sprawdza ich skróty. Uszkodzenie pliku zwraca HTTP 503.
- Poza tą symulacją publikacja v2 obejmuje wyłącznie manifest, podkład i `population/hourly.json`. Przykład pola w pliku populacji to `"view_v1":{"Start":1772514000000,"End":1772600400000,"Groups":[]}`. Grupa ma godzinę `HourMS`, indeksy `X,Y`, klasę `Movement` i liczność `Count`. Przed zapisem odrzucamy grupy poniżej 10 urządzeń w każdym rozłącznym przekroju godzina × pole × klasa. Nie publikujemy sum uzupełniających. API powtarza kontrolę przed filtrowaniem. Wyniki opisują widoczną część populacji. Całkowity brak widocznych grup w godzinie oznacza brak danych (`Total=-1`). Wersja 3 zawiera `view_v1` z członkostwem i przebiegiem GPS wyłącznie dla symulacji. Starsze wydania wymagają ponownego przeliczenia.
- API bez flagi wymaga lokalnej zmiennej `SENTINEL_PASSWORD` i HTTP Basic dla użytkownika `sentinel`. Oba serwery służą wyłącznie do lokalnego dev. Wydawca i podkład muszą być zaufane. Próg nie chroni przed wszystkimi atakami przez porównywanie wydań. Przed dostępem sieciowym potrzebne są TLS, autoryzacja ról i ocena ryzyka ponownej identyfikacji.

### Obsługa mapy i zakresu

- Zakres nad wynikami dotyczy całej analizy. Przedział godzinowy opisuje ostatni pomiar w godzinie. Oś poniżej danych ustawia chwilę odtwarzania w czasie Nowego Jorku. **Przepływy** dotyczą całego okresu. Liczą przejścia telefonów, także wielokrotne.
- **Rejony** są przybliżonymi lokalizacjami. **Skupiska** łączą zajęte pola 250 × 250 m stykające się bokiem lub narożnikiem. Jedno skupisko może obejmować kilka rejonów. Warstwę zmienisz nad mapą albo w wierszu miar. **Powiększ** zachowuje warstwę. **Nakładki** w symulacji pozwalają pokazać do czterech przepływów godzinowych i do ośmiu miejsc OSM z okresu.
- Wskaż symbol lub ustaw fokus w rankingu. Kliknięcie albo Enter otwiera inspektor. **Otwórz lokalizację** zachowuje zaznaczenie. Dopiero **Filtruj do…** przelicza wyniki. Escape zamyka najpierw pomoc lub dialog, potem szczegóły. Przycisk ⓘ objaśnia miarę i ograniczenia.
- Na mapie **Rejony** w symulacji użyj kółka nad kołem rejonu lub dwukliku, aby zobaczyć jego telefony. Z klawiatury wybierz rejon w rankingu i użyj **Pokaż telefony w rejonie**. Prawy przycisk otwiera menu w miejscu wskazania, Shift+F10 w środku mapy. Przyciski + i − lub klawisze zmieniają skalę. **Wróć do rejonów** przywraca cały kadr.
- Od trzykrotnego przybliżenia w tym trybie fioletowe punkty odpowiadają telefonom rejonu, szare należą do innych rejonów. Źródłem przypisania są pola i członkostwo po filtrowaniu w API. Każdy telefon ma własny punkt, również gdy właściciel posiada kilka urządzeń. Łącznik wskazuje miejsce nakładających się pomiarów. Nazwy pojawiają się w miarę dostępnego miejsca. Lista obejmuje też telefony poza kadrem. Wybierz wiersz, aby wyśrodkować mapę. Najedź lub kliknij znacznik, aby odczytać nazwisko, godzinę i położenie w metrach względem początku siatki. Na mapach grup, przy filtrze wieku i w wydaniu agregatowym przybliżenie nie odsłania urządzeń.
- Adres wskazuje widok i zasób w aktywnym wydaniu. Przegląd ma adres `/`, pozostałe widoki to `/groups`, `/places`, `/map`, `/forecast` oraz w symulacji `/people`, `/flows` i `/links`. Nieznany lub niedostępny adres prowadzi do przeglądu. Przykładowo `/overview/weekly?region=Chelsea` otwiera rytm tygodnia, `/map/gps` warstwę GPS, a `/groups/devices/compare` porównanie urządzeń. Parametry `from` i `until` oznaczają początek i wyłączny koniec zakresu w milisekundach UTC. Parametr `time` wskazuje chwilę analizy. Podczas odtwarzania aktualizujemy go przy zmianie godziny i po zatrzymaniu.
- **Wyczyść filtry** zachowuje widok i daty. **Widok początkowy** przywraca przegląd, zakres, chwilę i kamerę. Wstecz i Dalej odtwarzają zatwierdzone przejścia w tej samej karcie. Odświeżenie i otwarcie odnośnika w innej karcie odtwarzają parametry z adresu. Pozycje przewijania pozostają w pamięci karty. **Zapisz bieżący widok** zachowuje filtry, zakres, sekcję i warstwę na czas sesji karty. Starsze wpisy bez warstwy otwierają rejony. Nowy zapis wymaga zamknięcia profilu.
- W **Przeglądzie populacji** wybierz grupę obok zakresu dat. Rejon, dotychczasowe filtry populacji i ruch znajdziesz pod **Filtry**. Otwarcie grupy zachowuje daty i usuwa filtry populacji. W katalogu **Grupy** kliknij nazwę, aby otworzyć jej statystyki. Edycja, kopiowanie i usunięcie są w menu karty. Dopiero w statystykach wybierz **Porównaj**, grupę B i opcjonalnie temat w polu **Co porównać?**. Domyślnie widać wszystkie sekcje. Warunki raportu wynikają z definicji grup. Wybierz pełny tydzień na osi raportu, aby ograniczyć zakres. Poranki i parki wymagają wszystkich wizyt. Przy konflikcie wybierz zgodną miarę lub usuń warunki.

### Zakładki i analiza przejazdów telefonu

Zakładki dzielą widoki według zadania. Na przeglądzie przełączaj mapę, rytm i przemieszczenia, w lokalizacjach mapę i dostępne zestawienia, a w przepływach klasę ruchu. W katalogu profili przełączaj cały okres i bieżącą godzinę. Grupy mają oddzielne zadania i wybór zbioru. Na mapie populacji zakładki odpowiadają dostępnym warstwom.

- Po otwarciu osoby **Podsumowanie** pokazuje statystyki wybranego telefonu. Zmień wyjazdy na przyjazdy na histogramie, aby porównać liczbę zdarzeń w godzinach lokalnych. **Miejsca** pokazują także średnią długość zakończonego postoju w miejscu, obliczoną z czasu w wybranym okresie i liczby wizyt. **Powiązania** oraz **Prognozy** oddzielają porównania urządzeń od rytmu i przewidywań.
- **Przejazdy** zawierają całe podróże przecinające okres. **Powtarzalne trasy** korzystają z kierunków zwróconych przez API w `events.recurring`. Porównanie dotyczy wyjazdów w zakresie od początku włącznie do końca wyłącznie. Grupowanie używa pary identyfikatorów miejsc danego telefonu. Kierunek przeciwny stanowi inną trasę. Nazwy OSM są wskazówką i mogą się powtarzać.
- Średnie godziny wyjazdu i przyjazdu obliczamy osobno jako średnie kołowe czasu lokalnego z równą wagą każdego przejazdu. Przykładowo 23.50 i 00.10 dają północ. Gdy wektory się znoszą, pokazujemy kreskę. Wyjazd oznacza początek zarejestrowanego przejazdu. Średni czas wynika z różnic znaczników końca i początku. Dystans pochodzi z danych przejazdu. Przełącznik **Czas / Dystans** zmienia skalę słupków, a pionowa kreska pokazuje średnią z całego wyboru, również z pozostałych stron tabeli.
- **Mapa** w wierszu pokazuje tylko wybrany przejazd. **Pokaż trasę na mapie** nakłada przejazdy wybranego kierunku na wspólny podkład. Można przełączyć **Cała historia**, **Jeden przejazd** i **Powtarzalna trasa**. Rysujemy dostępne pomiary GPS od początku przejazdu do jego końca bez ostatniej granicy. Nie łączymy różnych przejazdów ani przerw dłuższych niż 45 s. Pierwsza i ostatnia próbka mogą przypadać wewnątrz przejazdu. Zmiana zakresu może wykluczyć trasę. Wtedy mapa pozostaje pusta do ponownego wyboru.
- Przycisk **GPS** otwiera dostępny dowód wyjścia. W inspektorze zakładka **Trasy** zachowuje też przeglądanie próbek pojedynczej trasy. Przykład `/people/s000017/trips?device=p017&page=2&measure=distance` wskazuje właściciela, telefon, stronę i miarę. Postoje mają ścieżkę `/people/:personId/places/:stayId/:period`, a dowód `/map/people/:personId/evidence/:itemId` z numerem próbki `sample`. Adres i historia przeglądarki mogą zawierać identyfikatory syntetyczne, wyszukiwany tekst i filtry. Udostępniaj je tylko uprawnionym odbiorcom. Próbki GPS i dane z pliku ewaluatora nie trafiają do adresu.

### Odczyty wykresów i historia postojów

Najedź na słupek **Pory dnia** lub przejdź do niego strzałkami. Pod wykresem widać przedział godzinowy, liczbę i udział przejazdów oraz średnią długość jazdy w minutach. Kliknięcie lub Enter przypina odczyt, Escape usuwa przypięcie. W listach wyboru strzałki pomijają wyłączone opcje. Powyżej 10 pozycji można wyszukać fragment nazwy lub grupy.

W **Profilach osób → Miejsca** wybierz postój z listy. **Historia** pokazuje zakończone wizyty od najnowszej. Ostatni postój dotyczy całego wybranego okresu, niezależnie od chwili odtwarzania. **Na mapie** centruje miejsce. Nazwy przybliżone i bliskość punktu OSM nie potwierdzają wejścia.

- W symulacji `GET /api/v1/devices/{id}` dodaje do API v1 opcjonalne `events.visits`. Przykładowy wpis to `{"place_id":"M1","start_ms":1772427600000,"end_ms":1772452800000,"clipped_start":true}`. Identyfikator miejsca należy do tego telefonu. API zwraca jedynie przydzielone do miejsc, zakończone wizyty przecięte z zakresem `[from, until)`. Opcjonalne flagi `clipped_start` i `clipped_end` wskazują obcięte granice. Przy braku pola wizyt w starszym API pozostają sumy i mapa. Starszy klient ignoruje nowe pole. Format wydania i ograniczenia trybu agregatowego pozostają bez zmian.
- **Rytm** pokazuje liczbę różnych dni z dowolnym fragmentem postoju w danym dniu tygodnia lub godzinie. Pod wykresem średnia uwzględnia wszystkie daty z danym dniem tygodnia lub godziną w zakresie, również bez wizyty. Dobę i godziny wyznacza zegar Nowego Jorku. Powtórzona godzina zwiększa czas, ale liczy się jako jeden dzień. Nocna wizyta pozostaje jednym wpisem. Czas trafia do właściwych godzin, dni i tygodni bez wypełniania przerw.
- Średnie godziny początku i końca liczymy kołowo, pomijając odpowiednio ucięte początki i końce. Średni czas wizyty jest sumą w zakresie podzieloną przez liczbę wizyt. Średnia dzienna uwzględnia każdą datę zakresu, także częściową. Od 7 dat wyświetlamy jej siedmiokrotność. **Dni** i **Tygodnie** pokazują faktyczne sumy, z podziałem tygodni w poniedziałek o północy.

### Automatyczne grupy współobecności

W zaufanej symulacji z rejestrem właścicieli publikacja v3 zawiera opcjonalny blok `discovery_v1` w `population/hourly.json`. [Kontrakt Go](../contracts/v1/discovery.go) przechowuje wersję, parametry, strefę, odcięcie i pełne tygodnie lokalne od poniedziałku. Każdy tydzień zawiera skład, indeksy krawędzi, odwołania do epizodów, liczniki odrzuceń i poprzedników. [Opis metody i przykład](discovered-groups.md) wyjaśniają progi oraz ciągłość. Ścieżka v2 i cache agregatów pomijają ten blok. Starsze wydania bez bloku zachowują kreator oraz dotychczasowe adresy. Zmiana znaczenia pól wymaga nowej wersji. Najpierw aktualizujemy czytnik.

Przy uprawnieniach do szczegółów `workspace.discovery` ogłasza tygodnie, wersję metody i wartość `release` łączącą ID wydania ze skrótem pliku populacji. Klient przekazuje tę wartość bez modyfikacji. Przykładowe żądania dla danych syntetycznych

- `GET /api/v1/discovery?week=2026-03-23` zwraca katalog. Pusty tydzień ma `Groups: []`.
- Opcjonalne `person_id` zwraca tagi i historię profilu. Alternatywne `group_id` zwraca grupę z połączeniami, dowodami i historią. Wartości `edge_ids` wskazują klucze w `Connections`, a `Episodes` wskazuje wpisy w `Proof`.
- `GET /api/v1/population` przyjmuje razem `discovery_id` i `week`. Oba endpointy obsługują parametr `release`. Nieznany tydzień, grupa, niewłaściwe wydanie lub niedostępna funkcja dają 404 w API dashboardu. Niepoprawne kombinacje parametrów dają 400. Brama AWS dodatkowo wymaga właściwego scope.
- Otwórz **Grupy → Odkryte**, wybierz tydzień, a następnie grupę. **Filtruj dashboard** utrzymuje stały skład przy zmianie dat. Powrót przez tag otwiera tę samą kartę. W prognozach filtr jest wstrzymany. W symulacji widoki telefonów pokazują urządzenia wszystkich właścicieli, rutyny korzystają z jednego telefonu reprezentującego osobę zgodnie z konwencją raportu aktywności. Rutyny dla mniej niż 10 osób i małych dopełnień są ukryte. Współobecność nie dowodzi znajomości ani jednoczesnego spotkania wszystkich członków.

### Grupy, kreator i porównanie

#### Statystyki i mapa grupy

Adres `/groups/population/stats/age%2F18%E2%80%9344` otwiera mapę i ranking grupy 18–44. Parametr `part=trips` wybiera przejazdy. Przykład porównania postojów to `/groups/population/compare?a=age%2F18%E2%80%9344&b=age%2F45%2B&metric=area&district=Central%20Park`. Zakres dat obowiązuje po obu stronach.

W API v1 pole `group_overview: true` w odpowiedzi workspace sygnalizuje obsługę statystyk. Przy dostępnym katalogu populacji klient może dodać `overview` do jednego lub obu zapytań aktywności, z wyłączeniem `morning: true`. Przykład dla `POST /api/v1/groups/activity?from=1767589200000&until=1775361600000`

```json
[{"segment":"age/18–44","overview":true,"root":{"field":"category","op":"=","value":"Wszystkie"}}]
```

Bez tego pola odpowiedź aktywności pozostaje bez zmian. Starsze API obsługuje raport tygodniowy. Nowe opcjonalne pole `Overview` zawiera analizę populacji ograniczoną do grupy, w tym `Regions`, `Series`, prognozy i [Routines](../internal/population/routines.go). Nie udostępnia identyfikatorów telefonów, śladów ani przekrojów wieku. Raport urządzeń `POST /api/v1/groups` zyskuje pole `Regions` z sumami telefonogodzin pasujących do warunków w nazwanych rejonach. Przykładowy widok to `/groups/devices/stats/all`.

- Dla wszystkich kategorii uwzględniamy cały segment. W grupie z warunkiem wizyty kwalifikujemy osoby z pasujących widocznych komórek pełnych tygodni OSM. Następnie analizujemy ich aktywność w wybranym zakresie. `Routines.Size` opisuje tę grupę, a zewnętrzne `Size` w raporcie OSM nadal opisuje cały segment. Wyniki wymagają co najmniej 10 osób. Dla członkostwa i rejonów ukrywamy też wyniki z dopełnieniem od 1 do 9 osób.
- Mapa liczy unikalne osoby z pomiarem w rejonie przez wybrany okres. `Routines.Areas` liczy zakończone postoje rozpoczęte w okresie według pola środka postoju, również poza punktami OSM. Częstość to liczba postojów na 100 osób w grupie. Zasięg to odsetek osób z postojem. Czas na postój uwzględnia wyłącznie minuty w zakresie. Rejon Central Park nie potwierdza wejścia do parku.
- Ogólne sumy postojów i miejsc obejmują zakończone postoje z miejscem, także rozpoczęte przed zakresem i zachodzące na zakres. Przejazdy przypisujemy według początku. Powtarzalny kierunek łączy tę samą parę miejsc w tej samej kolejności w co najmniej dwóch dniach. Liczby zdarzeń na osobę uwzględniają również osoby bez zdarzeń. Średni czas i dystans liczymy najpierw dla każdej osoby z obserwacjami, następnie uśredniamy wyniki osób.
- Dla stabilnej hipotezy domu liczymy pierwszy wyjazd z decyzją o wyjściu i ostatni powrót w lokalnym dniu. Średnie arytmetyczne minut od północy liczymy osobno dla każdej osoby, potem dla grupy. Przy porównaniu ruchu pokazujemy tylko godziny z klasyfikacją po obu stronach. Błąd prognozy obejmuje dostępne godziny każdej grupy.

#### Populacja syntetyczna

W symulacji domyślny widok **Populacja** wykorzystuje [agregaty aktywności](../internal/population/activity.go). **Urządzenia** zachowują dotychczasowe definicje i wykresy. W wydaniu agregatowym v2 nie ma wymiarów demograficznych, metadanych aktywności ani trasy HTTP do tych obliczeń.

Kreator rozdziela segment populacji, warunki dotyczące wizyt oraz miarę. Wybieramy jedno pasmo wieku (18–44, 45+), zajęcie lub narodowość. Nie przecinamy tych wymiarów. Lista B zawiera wyłącznie grupy z tego samego wymiaru co A. Warunki AND i OR dotyczą kategorii miejsca, typu dnia, dnia tygodnia, sześciogodzinnej pory i rejonu. Dostępne wartości podpowiada pole `activity` w `GET /api/v1/workspace`, wyliczone z widocznych klas całego wydania. Wartość może nie wystąpić w wybranym tygodniu. Nazwa, segment i drzewo reguł trafiają do `sentinel.activity.v1` w pamięci lokalnej przeglądarki. Miara i zakres czasu należą do analizy.

Przykład `POST /api/v1/groups/activity?from=1774756800000&until=1775361600000` dla przypiętej historii z 90 dni

```json
[
  {"segment":"age/18–44","root":{"op":"AND","children":[{"field":"category","op":"=","value":"Park"}]}},
  {"segment":"age/45+","root":{"op":"AND","children":[{"field":"category","op":"=","value":"Park"}]}}
]
```

Odpowiedź zawiera rozmiar segmentu `Size`, widoczne agregaty `Cells` i podgląd `SQL`. Obowiązują limity drzewa i składni żądania jak w trybie urządzeń. Dopuszczamy operatory `=` i `<>` oraz wartości z katalogu pól. Dla kategorii `Wszystkie` dopuszczamy wyłącznie równość. Pole `morning: true` wymaga wszystkich kategorii bez dodatkowych warunków i tej samej miary po obu stronach.

**Co mierzymy w raporcie tygodniowym OSM.** Dla każdego fikcyjnego właściciela wybieramy jeden telefon, pierwszy według identyfikatora, aby uniknąć wielokrotnego liczenia tych samych postojów. Starsza symulacja bez kluczy właścicieli ma po jednym telefonie na postać. Wykorzystujemy zakończone postoje z opublikowanego zbioru wizyt, z promieniem p90 do 80 m. Przyjęty limit 6 godzin ogranicza udział długich pobytów. Przypisujemy najbliższy punkt OSM w odległości poniżej 80 m. Zachowujemy parki, gastronomię oraz handel i usługi. Rejon wynika z pola środka postoju. To przybliżenie nie potwierdza wejścia, rekreacji ani celu podróży. Błędy dopasowania, niepełny katalog OSM i luki pomiarów wpływają na wyniki.

**Ochrona.** Stałe tygodnie lokalne liczymy wstecz od końca ostatniego pełnego dnia wydania. Uwzględniamy pełne bloki w zakresie. Całą długość postoju zaliczamy do tygodnia rozpoczęcia. Odrzucamy kategorie z mniej niż 10 różnymi właścicielami w segmencie i tygodniu. Małe grupy demograficzne łączymy w „Pozostałe”, o ile razem osiągają próg. Przy zbyt małym ukrytym dopełnieniu pomijamy dodatkową grupę. Rzadkie podziały czasu i rejonu łączymy przed filtrowaniem, w razie potrzeby także z najmniejszą widoczną klasą. Połączony wymiar nie pasuje również do nierówności. Kolejne zapytania wybierają całe, wcześniej przygotowane klasy. Nie jest to gwarancja prywatności różnicowej. Funkcja wymaga przypiętej symulacji i nie służy analizie rzeczywistych osób.

**Porównania.** Klient dopasowuje wspólne pary tygodnia i kategorii. Brak wyniku nie oznacza zera. Częstość to liczba widocznych wizyt na 100 osób z rejestru na uwzględniony tydzień. Średnia długość to suma minut podzielona przez liczbę wizyt. Popularność i profil dnia pokazują udział w widocznych wizytach, z osobną klasą dla połączonych pór. Dni pon.–pt. i weekend porównujemy wyłącznie dla par z widocznymi oboma typami dni, dzieląc częstości odpowiednio przez 5 i 2. Różnice udziałów podajemy w punktach procentowych. Zakres min.–maks. przedstawia zmienność tygodniową, nie przedział ufności.

**Poranki.** Osobne zestawienie liczy pierwszy początek kwalifikującego się postoju w przedziale [06:00, 12:00) na właściciela i dzień. Tydzień wymaga 10 różnych właścicieli. Średnia obejmuje tylko poranki z takim zdarzeniem. Symulacja nie publikuje czasu snu ani pobudki.

Podgląd SQL wymaga chronionych widoków jednego wydania `synthetic_activity_v1` i `synthetic_mornings_v1`. Wspólne pola to `segment_key, week_start, week_end, population_size, contributors`. Pierwszy widok dodaje `category, day_type, day_period, area, weekday_name, visits, dwell_min`, drugi `morning_count, morning_minutes` (suma lokalnych minut od północy). Wymiary połączone mają wartość SQL NULL. Do widoków mogą trafić tylko klasy po wszystkich etapach ochrony. SQL wybiera statystyki potrzebne do obliczeń w [dashboardzie](../dashboard/src/lib/activity.ts). API nie wykonuje zapytań w AWS. Widoki nie zostały wdrożone w Glue.

#### Urządzenia

Wersja v1 dodaje do workspace pole `dimensions` z dostępnymi rejonami i klasami ruchu. Dashboard wymaga aktualizacji API, bez zmiany formatu wydania. Grupy zapisujemy jako nazwy i drzewa warunków w `localStorage` pod kluczem `sentinel.groups.v1`. Są wspólne dla wydań w tej samej przeglądarce i pod tym samym adresem. W nazwach nie umieszczaj danych osobowych. Zmiana znaczenia pól wymaga nowej wersji. Przypięcie i warunki porównania trafiają do parametrów `pin`, `left` i `right`. Lokalna biblioteka grup i niezapisane zmiany formularza pozostają w przeglądarce.

`POST /api/v1/groups?from=1770008400000&until=1770094800000` przyjmuje tablicę jednego lub dwóch drzew. Granice pełnych godzin UTC należą do jednego wydania, koniec jest wyłączny. Przykład podglądu grupy

```json
[{"op":"AND","children":[
  {"field":"local_hour","op":">=","value":7},
  {"op":"OR","children":[
    {"field":"region","op":"=","value":"Chelsea"},
    {"field":"movement","op":"=","value":"local"}
  ]}
]}]
```

Dopuszczamy `=` i `<>` dla nazw rejonów i klas ruchu oraz dodatkowo `>=` i `<=` dla liczb całkowitych `local_hour` (0–23) i `iso_day` (poniedziałek 1, niedziela 7) w strefie wydania. Limit wynosi 32 KiB na żądanie, 64 węzły i 5 poziomów bloków na drzewo. Niepoprawne żądanie daje HTTP 400. Nie przyjmujemy SQL, identyfikatorów, wieku ani jednostek.

[Go](../internal/population/groups.go) buduje raz rozłączne agregaty godzina × rejon × klasa. W v2 korzysta tylko z pól już objętych progiem 10. W przypiętej symulacji łączy małe rejony w „Pozostałe rejony” oddzielnie dla godziny i klasy. Każdy wynikowy koszyk musi mieć co najmniej 10 telefonów. Dopiero potem stosujemy warunki. Powtarzanie i łączenie filtrów operuje na tych samych całych koszykach. Nie publikujemy sumy sprzed ukrycia ani list członków. Jest to ochrona w obrębie wydania, bez gwarancji prywatności różnicowej.

Każdy wynik zawiera `SQL` i `Series`. Podgląd SQL zakłada widok `population_groups_v1(hour_ms bigint, region varchar, movement varchar, local_hour integer, iso_day integer, devices bigint)` ograniczony do jednego wydania, wypełniony wyłącznie wierszami GroupRows. Dostęp do tego widoku musi być odseparowany od tabel źródłowych. Wdrożenie widoku w Glue i weryfikacja w Athenie pozostają otwarte. Lokalnie API ocenia warunki w Go, bez wykonania SQL. Klient czeka 250 ms, przerywa zastąpione żądanie i pamięta do 12 odpowiedzi dla drzew i przedziałów w czasie życia strony.

W porównaniu obie serie wykorzystują tylko wspólne godziny UTC z klasyfikacją. API uzupełnia luki w obu szeregach przez `Total=-1`. Udział ruchu to suma telefonogodzin z przemieszczeniem ≥100 m podzielona przez sumę sklasyfikowanych telefonogodzin tej grupy. Różnicę A − B podajemy w punktach procentowych. Mapy cieplne, trend i podsumowanie korzystają z tych samych godzin. Wybór godziny nie wykonuje zapytania o grupy.

### Historia i obiekty symulacji

- `GET /api/v1/tracks/1772542800000` zwraca słownik urządzeń z posortowanymi próbkami `[ms UTC, x w dm, y w dm]` oraz pierwszą próbką kolejnej godziny do interpolacji na granicy. Warstwa GPS symulacji, mapa telefonu i jego inspektor pobierają bieżącą godzinę i następną w zakresie. Oglądanie mapy agregatów nie wymaga śladów. Przybliżenie do telefonów rejonu pobiera tylko godzinę analizy. Korzysta z ostatniego pomiaru w tej godzinie z wyłączeniem próbki z kolejnej godziny. Klient odrzuca próbkę spoza końca zakresu. Interpolacja liniowa wymaga dwóch próbek odległych o najwyżej 45 sekund. Poza nimi mapa pokazuje ostatnią znaną pozycję przez najwyżej 45 sekund od pomiaru, a potem punkt znika. Każdy telefon ma własny punkt również podczas postoju. Położenie dotyczy chwili, kolor i przypisanie do pola dotyczą całej godziny. Kliknięcie punktu GPS otwiera odczyt i pozwala przejść do profilu bez filtrowania po polu. Lista GPS udostępnia te same pozycje i rodzaje odczytów bez wskazywania punktów na mapie.
- Parametry `cohort=moving`, `cohort=young`, `cohort=middle` lub `cohort=older` można łączyć z ruchem, regionem, początkiem przepływu `origin`, polem, miejscem `place` i czasem. Przykład to `GET /api/v1/population?cohort=middle&movement=long`. Przedziały 18–44, 30–59 i 45–120 nakładają się. Nie tworzymy grup dla nieletnich. Widok urządzeń liczy każdy telefon, a grupy wieku i liczby różnych osób używają klucza właściciela. Po zastosowaniu filtrów właściciel w grupie wieku liczy się raz w godzinie. Wystarczy jeden pasujący telefon z przemieszczeniem netto ≥100 m. W pozostałych przypadkach wynik jest poniżej progu, jeśli choć jeden telefon ma klasyfikację, albo niepełny. Dla wieku pomijamy godzinę, jeśli którakolwiek z tych trzech niepustych kategorii liczy mniej niż 10 osób. Nie udostępniamy w tym wyniku członkostwa, GPS ani miejsc. Wspólne osoby i zasięg regionalny podajemy od 10 różnych osób w przedziale. Ukrywamy także wyniki, gdy poza grupą lub rejonem pozostałoby od 1 do 9 właścicieli z wybranego zbioru. Dla grup wieku mapa pokazuje liczbę różnych osób w całym wybranym okresie w punktach odniesienia rejonów, także gdy wynik godzinowy jest ukryty. Jedna osoba może wystąpić w kilku rejonach. Filtr `device` jest niedostępny z grupą wieku. Dane indywidualne pozostają dostępne osobno w symulacji.
- Punkty z [wycinka OSM](../testdata/nyc/README.md) łączymy przestrzennie z historią w Go. Dla urządzenia w godzinie liczy się pierwsza obserwowana bliskość centrum POI do 80 m trwająca co najmniej 5 min, bez przerwy powyżej 45 s. Ranking mierzy telefonogodziny w pobliżu miejsca. Nie jest liczbą wejść ani potwierdzeniem relacji z obiektem. Dłuższy postój może wystąpić w kilku godzinach. Klasyfikacja pochodzi z bieżącego wycinka OSM.
- W grupie wieku nie rozróżniamy braku danych od ukrycia wyniku. W widoku prognozy wykres dotyczy wyłącznie bieżącego wyboru. Historia przeglądarki zachowuje parametry nawigacji bez wyników. Cofnięcie zachowuje okres. Po zmianie danych OSM uruchom API ponownie. Dla wcześniejszych wydań bez historii wykonaj `make test-local`.

### Interpretacja

[Agregator Go](../internal/population) uwzględnia wiarygodne pomiary Clean dostępne do końca godziny. Jeden telefon ma jedno pole 250 m według ostatniej pozycji. Nazwa rejonu pochodzi z najbliższego punktu orientacyjnego. Skupiska to spójne składowe zajętych pól stykających się bokiem lub rogiem. Gęstość dotyczy powierzchni zajętych pól. Łuk łączy rejon początkowej próbki z końcowym. Jaśniejszy koniec wskazuje cel. Mapa pokazuje do czterech największych przepływów, wymagających przynajmniej dwóch urządzeń w tej samej klasie, godzinie i kierunku. Ranking sumuje przejścia w przedziale, także kolejne przejścia tego samego urządzenia. Przemieszczenie od 100 m do poniżej 1 km to ruch lokalny, od 1 km daleki. Odstęp skrajnych próbek poniżej 30 minut daje klasę niepełną. Obserwacja telefonu nie oznacza potwierdzonej obecności człowieka.

Pole i klasa opisują godzinę UTC [h, h+1 h). Filtry łączymy koniunkcją, a powtarzane pola przez sumę zbiorów. Powtórzenie innego parametru, błąd kodowania lub nieznany filtr daje HTTP 400. Pomiary muszą mieć dokładność ≤30 m. Błąd obu końców może zmienić klasę lub przypisanie do pola. Obliczenia dla punktów odniesienia i POI używają projekcji WGS84 z Clean. Podkład w przeglądarce ma lokalną skalę przybliżoną. Gęstość to liczba telefonów podzielona przez liczbę zajętych pól razy 0,0625 km² w mianowniku.

W odpowiedzi REST v1 doszły pola `Classified` i `Pairs`. Dotychczasowe klucze i formaty plików pozostają zgodne. Klient wymaga zaktualizowanego API. Przykład wybranych pól dla godziny z jedną niepełną obserwacją i jedną klasyfikacją powyżej progu to `{"Total":3,"Classified":2,"Moving":1}`.

| Pole | Znaczenie |
|---|---|
| Total | Telefony z pomiarem lub różni właściciele w grupie wieku. −1 oznacza brak danych, ukrycie godziny lub brak próbki wskazanego telefonu. Zero oznacza pusty wynik filtra w widocznej godzinie. |
| Classified | Podzbiór z odstępem skrajnych próbek ≥30 min. Odstęp nie mierzy czasu aktywności. |
| Moving | Liczba sklasyfikowanych z przemieszczeniem netto ≥100 m. Udział to suma Moving / suma Classified dla danego zakresu, dnia tygodnia lub godziny lokalnej. Przy zerowym mianowniku brak wyniku. Pierścień pokazuje strukturę całego Total. |
| Hours | Suma widocznych Total w zakresie. Telefonogodzina lub osobogodzina oznacza wystąpienie w koszyku czasu, bez wymogu ciągłej obserwacji. |
| Previous, PreviousMoving | Total i Moving z poprzedniej doby lokalnej. Przy braku klasyfikacji PreviousMoving jest puste. |
| Cases, Pairs | Liczby ocenionych godzin MAE oraz par dla korelacji w zakresie. Series i Distribution mają indeksy całego wydania. Pola i skupiska są liczone tylko dla zakresu. |

Prognoza Moving (telefony lub właściciele w grupie wieku) wykorzystuje średnią dla tej samej lokalnej godziny z poprzednich 28 dób przy minimum 7 dostępnych wartościach. Wymagamy dodatniego Classified w godzinach historii i oceny. Wynik warunkowy może zawyżać typową liczność rzadkich grup. Pomijamy nieistniejące godziny, a powtórzone dopasowujemy według przesunięcia UTC. P10 i P90 to wartości na pozycjach ⌈0,1 N⌉ i ⌈0,9 N⌉ od 1 w rosnącej próbie. Nie gwarantują pokrycia przyszłych obserwacji. MAE to średni błąd bezwzględny na dostępnych godzinach oceny. Współczynnik Pearsona porównuje ruch z poprzednią dobą przy minimum trzech parach i zmienności obu szeregów. Pole P jest rangą (1 + liczba wartości historycznych ≥ obserwacja) / (1 + liczba próbek) z wyróżnieniem wartości ≤0,05. To wskaźnik eksploracyjny bez korekty wielu porównań. Rytm tygodniowy i skorelowane dni ograniczają jego interpretację. Starszy model SQL prognozuje urządzeniominuty, więc jego MAE ma inną jednostkę.

Opcjonalny plik ewaluatora służy wyłącznie do nałożenia znanych miejsc na ślad. Przykład formatu z umownym punktem testowym

```json
{"run_id":"nyc","release_id":"v01","places":[{"phone_id":"p017","lat_deg":40.748,"lon_deg":-73.985}]}
```

Plik JSON do 1 MB wczytuje się ręcznie w informacjach o wydaniu. Przeglądarka wymaga zgodnych identyfikatorów przebiegu i wydania, znanych telefonów i poprawnych współrzędnych. Porównanie pozostaje w pamięci karty. Nie trafia do API ani do obliczeń prognoz.

### Nazwy postojów i obszarów

API v1 dodaje opcjonalne `profile.labels` w odpowiedzi urządzenia, np. `{"M1":{"name":"West 23rd Street","kind":"Ulica","confirmed":false}}`. Kluczem pozostaje lokalne `place_id` telefonu. Etykiety obejmują też cele prognoz z wybranego okresu. Starsze wydania pozostają bez zmian. Przy braku etykiety interfejs pokazuje „Nieznane miejsce”.

Serwer korzysta z [lokalnych danych © OpenStreetMap contributors](../testdata/nyc/README.md) i zapamiętuje wyniki według punktu i promienia w pamięci na czas obsługi wydania. Nie wysyła zapytań do zewnętrznych usług. Dla przypiętej symulacji sprawdza nazwane węzły OSM do 5 m od środka postoju przy promieniu p90 do 10 m. Drugi obiekt w promieniu 15 m wyklucza dopasowanie. Znak ✓ oznacza zgodność współrzędnych do 1 m przy p90 do 5 m. Pozostałe dopasowania oznaczamy ≈. To heurystyka geograficzna. Nie potwierdza wejścia, zajęcia ani obecności firmy w dniu pomiaru.

Przy niejednoznaczności, obiekcie mieszkalnym lub samym środku obwiedni używamy najbliższego nazwanego odcinka ulicy w odległości poniżej 100 m lub rejonu. Nie podajemy numerów domów. W trybie agregatowym pole `Area` w `Cells` i `Clusters` to przybliżona ulica środka pola 250 m lub rejon. Skupiska z wielu pól mają rejon środka ważonego licznością. Obowiązuje dotychczasowe ukrywanie małych grup i brak dostępu do profili.
