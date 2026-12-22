# Automatyczne grupy osób w Sentinel

**Status — implementacja lokalna i testy symulacji.** Pierwsza wersja obejmuje wykrywanie powtarzalnej współobecności w zaufanej symulacji, historię tygodniową i przejście od grupy do osób oraz epizodów. Wszystkie sesje dashboardu z dostępem do tego samego szczegółowego wydania widzą ten sam katalog. Wynik może być pusty.

**Scenariusz odbioru.** Po publikacji analityk otwiera profil osoby, klika tag „Współobecność · G17”, widzi pozostałych członków i uzasadnienie, przechodzi do epizodu na mapie, wraca do tej samej grupy i porównuje skład z poprzednim tygodniem. Po otwarciu linku w czystej przeglądarce widzi ten sam wynik dla tego samego wydania. Nie tworzy wcześniej żadnej reguły.

## Co już działa i co zmieniamy

| Obecny element | Decyzja |
|---|---|
| [FeaturesJob](../internal/jobs/features.go), [Encounters](../internal/mobility/encounters.go) | Zachować detekcję telefonu i identyfikatory epizodów. Dopiero przy agregacji przejść na osoby. |
| [minutes](../analytics/sql/minutes.sql) i [pair_day](../analytics/sql/pair_day.sql) | Użyć minut do pokrycia osób. Porównać bilans par telefonów z pair_day, które nie rozróżnia tłumu i nie deduplikuje właścicieli. |
| [Publisher.Run](../internal/release/publish.go) | Wywołać wspólny pakiet Go po agregacji SQL w ścieżce zaufanej symulacji z rejestrem, przed podpisaniem wydania skrótami. Nie dodawać osobnego stanu Step Functions na start. |
| [Snapshot](../internal/dashboard/snapshot.go), [Workspace](../internal/dashboard/workspace.go) | Raz wczytać członkostwo i zbudować indeksy. API nie uruchamia detektora. |
| [useGroups](../dashboard/src/hooks/useGroups.ts) | Zachować kreator, porównania, stare linki i lokalne filtry. Dodać tryb „Odkryte” obok „Populacja” i „Urządzenia”. Nie migrować filtrów telefonogodzin do członkostwa osób. |

## PR 1 — kontrakt i mały przebieg wzorcowy

- [x] W `contracts/v1` zdefiniować opcjonalny blok `discovery_v1` w chronionym skrótem `population/hourly.json` wydania v3. Zapisać wersję reguł, parametry, strefę, odcięcie, okna, grupy, krawędzie z odwołaniami do epizodów oraz poprzedników grup. Powiązać wersję konfiguracji z identyfikatorem wydania. Udokumentować przykład w [publikacji](publication.md).
- [x] Klucz osoby to `Device.Owner.ID` z [rejestru](../contracts/v1/entities.go). Brak rejestru w starszym wydaniu wyłącza funkcję. Nieznany telefon w wydaniu deklarującym kompletny rejestr przerywa publikację. Nigdy nie korzystać z relacji generatora ani z `truth`.
- [x] Przygotować mały syntetyczny przebieg z dwiema trójkami, jednym łącznikiem, osobą z dwoma telefonami, tłumem i przerwą GPS. Zapisać oczekiwane członkostwa i brakujące dowody osobno od wejścia detektora.

Przykład wpisu grupy w oknie `2026-02-02` ze skróconym identyfikatorem. Indeksy krawędzi odnoszą się do tablicy `Edges` tego tygodnia.

```json
{
  "group_id": "g17",
  "kind": "co_presence",
  "members": ["p01", "p02", "p03"],
  "edge_ids": [0, 1, 2],
  "predecessors": ["g17"]
}
```

**Odbiór.** Test producenta i konsumenta odrzuca zduplikowanych członków, nieznane osoby, osierocone krawędzie i nieobsługiwaną wersję bloku. Starsze v1/v3 bez bloku nadal się otwierają. Agregatowe v2 pozostaje bez zmian.

## PR 2 — tygodniowy graf osób podczas agregacji

- [x] Dodać czysty pakiet `internal/discovery` i parametry w `configs`. Przekazywać rejestr, epizody, pokrycie, strefę i odcięcie jawnie. Wydzielić pojedynczy odczyt Parquet epizodów z `edition.phones`. Przekazać wynik także do odkrywania grup. Pliki zdarzeń telefonów powielają tę samą parę.
- [x] Wspólny SELECT dla Trino i Atheny wyprowadza z `minutes` maskę obserwowanych minut telefonu w godzinie UTC. Wydzielić obecne CTE pokrycia z `pair_day` do współdzielonej relacji. Zaktualizować kolejność SQL, schematy, plan wykonania, odczyt publikacji i testy zgodności. Łączyć maski urządzeń osoby przez OR, maski dwóch osób przez AND. Przetwarzać tylko pary z epizodami.
- [x] Okna od poniedziałku 00:00 do następnego poniedziałku w strefie wydania, koniec wyłączny. Używać dat lokalnych i godzin UTC, także dla 167/169 godzin. Pominąć niepełne tygodnie na brzegach. Nie zmieniać istniejących tygodni raportu OSM liczonych od końca wydania. Przestrzegać [odcięcia dziennego](architecture.md#wersje-i-kompletność) i sprawdzić dostępność danych na granicy tygodnia.
- [x] Pominąć pary telefonów tej samej osoby. Kanonizować parę właścicieli, przyciąć epizody do okna, wykluczyć tłum przed scaleniem i policzyć każdą wspólnie obserwowaną minutę najwyżej raz. Zachować osobno dowody ruchu i postoju oraz liczbę minut wykluczonych. Przy braku pokrycia udział pozostaje nieznany.
- [x] **Progi pilotażowe do kalibracji** — odrzucić epizody z `CrowdP50 >= 5`, wymagać co najmniej 3 dni ze współobecnością, 30 minut razem i 12 godzin wspólnego pokrycia w tygodniu. Zapisywać powód odrzucenia w licznikach. Porównać wynik z wariantem bez filtra tłumu. Sam niski tłok nie wyklucza transportu.

**Odbiór.** Dwa telefony jednej osoby nie tworzą połączenia ani nie podwajają czasu. Udział mieści się w [0,1]. Sprawdzić progi po obu stronach, północ, zmianę czasu, spóźnione dane i brak pokrycia. Dla par z jednym telefonem na osobę uzgodnić mianownik z `pair_day`.

## PR 3 — odkrywanie grup i ciągłość historii

- [x] Na początek zastosować perkolację klik dla k=3. Znaleźć trójkąty przez przecięcia list sąsiadów. Łączyć trójkąty mające wspólną krawędź. Członkowie składowej trójkątów tworzą grupę. Jedna osoba może należeć do kilku grup. Pojedynczy most nie skleja dwóch społeczności. Pary i łańcuchy pozostają w Powiązaniach. To kryterium wykrywa powtarzalne pary, nie dowodzi jednoczesnego spotkania całej grupy.
- [x] Sortować wejścia i wyniki. Nadać trwały w obrębie historii identyfikator z wersji metody, pierwszego tygodnia i posortowanego składu. Dla kolejnych tygodni liczyć Jaccarda zbiorów osób. Przy wzajemnie najlepszym jednoznacznym dopasowaniu ≥ 0,5 zachować ID. Przy wielu kandydatach powyżej progu zapisać powiązania podziału lub połączenia i nadać nowe ID. Remis oznaczyć jako niejednoznaczny. Nie łączyć automatycznie różnych wersji metody.
- [x] Różnicować składy tylko dla porównywalnych okien. Jeżeli dla znikającej osoby brakuje wymaganego wspólnego pokrycia z poprzednimi sąsiadami, oznaczyć brak danych i wstrzymać wniosek o odejściu lub rozpadzie. W pierwszej wersji nie dopasowywać przez lukę. Korekta wcześniejszego tygodnia wymaga odtworzenia dalszej historii w nowym wydaniu.
- [x] Pokazywać neutralną nazwę, liczbę dni, minuty i dowody przynależności. Bez procentów „pewności” i przypisywania relacji społecznych. Wynik jest retrospektywny w obrębie wydania.

**Odbiór.** Testy obejmują dwa trójkąty ze wspólnym wierzchołkiem, wspólną krawędzią, mostem, samą parę, zmianę jednej osoby, podział, połączenie, remis i lukę. Permutacja wejścia i ponowienie dają identyczne wyniki. Przed integracją UI sprawdzić rozkład wielkości grup w symulacji. Jeśli wykrywane są wyłącznie gigantyczne składowe lub brak trójkątów, zbadać dane i porównać metodę z alternatywą na osobnym ziarnie. Nie wymuszać grup dla demonstracji.

## PR 4 — publikacja i API wspólnego katalogu

- [x] W `internal/release` zapisać blok raz, przed manifestem. W `internal/dashboard` zweryfikować metadane przy `Decode` i referencje przy tworzeniu indeksów, usunąć również z pól struktury w `Snapshot.aggregate()`. Po odczycie szczegółowej migawki zbudować indeksy tydzień → grupa → osoby i tydzień → osoba → grupy. Sprawdzić limit 512 MiB cache gob. Nie powielać śladów ani pełnych epizodów.
- [x] Dodać do [kontraktu tras](../contracts/v1/endpoints.json) i `Workspace` odczyt `GET /api/v1/discovery?week=2026-02-02`. Opcjonalny `person_id` zwraca tagi osoby, `group_id` zwraca skład, poprzedników, zmiany i odwołania do dowodów. Parametry wzajemnie wykluczające. `GET /api/v1/workspace` ogłasza dostępne tygodnie i wersję metody tylko przy dostępie do szczegółów.
- [x] Stosować te same ograniczenia co dla profili syntetycznych na każdej trasie, także po bezpośrednim wywołaniu API. Bez dostępu do szczegółów zwracać 404. Błędne parametry dają 400, nieznana grupa lub tydzień 404, poprawny tydzień bez grup 200 z pustą listą. Weryfikować spójność wydania przy każdym odczycie. Dla nieaktualnego linku pokazać komunikat i wybór aktywnego katalogu.
- [x] Dodać do zapytań analitycznych parę `discovery_id` i `week`. Serwer rozwiązuje ją do właścicieli i ich telefonów. Współdzielić `population.Filter.Members` oraz wydzielić część [Activity.Overview](../internal/population/routines.go) liczącą statystyki wskazanych osób. Zachować progi liczebności i małego dopełnienia dla rutyn oraz statystyk osób. Szczegółowa symulacja zachowuje dostęp do telefonów i ich mapy. Mała grupa może mieć kartę i dowody w symulacji, przy ukrytych miarach pokazać powód. Pusty zbiór nigdy nie oznacza całej populacji.

**Odbiór.** Test przechodzi od publikacji przez `release.Load`, `Decode`, zapis i odczyt gob do HTTP. Sprawdzić oba warianty tej samej migawki, uszkodzony skrót, przerwane ponowienie i brak aktywacji niekompletnego wydania. W agregacie nie ma identyfikatorów, składu, indeksów ani dowodów. Dla przykładowej grupy lista osób i tagi profili są wzajemnie zgodne.

## PR 5 — pierwszy pełny przepływ w dashboardzie

- [x] W [routes.ts](../dashboard/src/routes.ts), `useRoute` i `useDashboard` obsłużyć np. `/groups/discovered/stats/g17?week=2026-02-02&release=…`. Zachować dotychczasowe adresy i obsługę Wstecz. Nowy tryb czyta API niezależnie od `useGroups`. Klucze cache zawierają wydanie, tydzień, ID i filtry. Nie umieszczać składu w URL ani localStorage.
- [x] W [Groups.tsx](../dashboard/src/views/Groups.tsx) dodać katalog z liczbą osób, tygodniem, zmianą składu i stanem pokrycia. Karta grupy zawiera przegląd, członków, dowody i historię. Z karty przejść do profilu, a z profilu przez tag do karty. Uzasadnienie pokazuje konkretne pary oraz dni obserwacji.
- [x] W Powiązaniach otworzyć wskazany epizod z oryginalnymi telefonami i czasem. Na mapie wykorzystać istniejące pobieranie GPS na żądanie. Po powrocie przywrócić tydzień, zakres i zaznaczoną osobę.
- [x] Rozróżnić brak funkcji, brak pełnego tygodnia, brak wykrytych grup, słabe pokrycie, ukrytą statystykę i błąd pobierania. Tagi jako linki obsługiwane klawiaturą z czytelną nazwą.

**Odbiór.** Przejść scenariusz z początku planu w dwóch profilach przeglądarki. Zmiana telefonu na profilu nie zmienia tagów właściciela. Odświeżenie linku przywraca kartę. Wydanie bez funkcji nadal obsługuje kreator i porównania.

## PR 6 — wspólny filtr i porównania we wszystkich widokach

**Zasada czasu.** Przy pierwszym wyborze użyć ostatniego pełnego tygodnia kończącego się najpóźniej na końcu zaznaczonego zakresu. Jeśli go brak, pokazać wybór tygodnia. Po wyborze przypiąć skład i jawnie pokazywać „Skład z 2–8 lutego” obok zakresu analizy. Przesuwanie mapy w czasie i zmiana dat analizują te same osoby. Zmiana tygodnia składu wymaga jawnego wyboru. Przy braku grupy w nowym tygodniu pokazać historię, bez cichej zamiany grupy.

| Widok | Działanie i sprawdzenie |
|---|---|
| Przegląd populacji | Wspólny filtr w pasku narzędzi. Przeciąć skład z rejonem, ruchem i oknem. Usunięcie grupy zachowuje pozostałe filtry. |
| Osoby i profil telefonu | Lista unikalnych właścicieli, tagi i historia zmian. Przejście do innego telefonu zachowuje kontekst osoby. |
| Mapa i odtwarzanie | Ograniczyć punkty i ślady do telefonów członków. Opisać oddzielnie liczbę osób i urządzeń. Bez obchodzenia ukrycia warstw zbiorczych. |
| Miejsca, postoje i OSM | Przeliczać rankingi i zasięg z wybranego składu. Zachować odrębne granice tygodni OSM. Nie przypisywać filtrowi gotowej statystyki całego segmentu. |
| Przepływy, trasy i przejazdy | Filtrować zdarzenia po właścicielu przed agregacją. Sprawdzić mianownik i przejście do dowodów. |
| Powiązania | Pokazywać wewnętrzne pary grupy, rozróżnić wszystkie epizody od tych użytych do odkrywania. |
| Grupy i porównanie A/B | Porównać dwie grupy w tym samym tygodniu i zakresie. Pokazać liczebność, część wspólną, częstości na 100 osób oraz blokady dla małych zbiorów i różnic. Zamiana stron odwraca znak różnicy. |
| Prognozy | W pierwszej wersji pozostawić prognozę całej populacji z jawnym opisem i wyłączonym filtrem. Nie oceniać przeszłości na podstawie grupy wykrytej później. Osobny eksperyment wymaga odtworzenia składu na moment decyzji. |

**Odbiór.** Dla znanej grupy sprawdzić wyniki każdego widoku na ręcznie policzonej próbce. Przetestować link bezpośredni, zmianę wydania, cofnięcie, ponowienie po błędzie, puste przecięcie i odpięcie filtra. Nie wyświetlać wartości globalnych jako wyniku grupy.

## PR 7 — weryfikacja jakości i wdrożenie

1. **Przy każdym PR** uruchomić `make test`, po zmianach dashboardu `make test-dashboard`, po zmianach kontraktu tras lub infrastruktury również `make test-infra` z atrapami i planem bez apply. Rozszerzyć [plan testów](testing.md) i dokumentację zmienionych kontraktów w tym samym PR.
2. **Lokalnie z Dockerem** uruchomić `make test-local` dla starego scenariusza i odtworzyć [90 dni, 100 osób](population.md) w nowym katalogu. Rozszerzyć `TestSimulationHistory` o pełne tygodnie, DST, tagi, deduplikację i odtworzenie dowodów. Sprawdzić faktyczny zakres historii epizodów względem publikacji. Nie interpretować brakujących partycji jako tygodni bez grup.
3. **Ocena jakości** na oddzielnym zbiorze syntetycznym z oznaczonymi wzorcami. Zmierzyć precyzję i czułość dla par należących do tej samej grupy, udział osób bez przypisania, największą grupę i stabilność między tygodniami. Porównać tłum włączony i wyłączony, zwykłe i pogorszone pokrycie. Jones i Alysa z [demo](demo.md) służą do kontroli pary, dwie osoby nie wystarczą do testu trójkąta. Tylko osobna rola oceny czyta `truth`. Ustalić progi odbioru na zbiorze kalibracyjnym przed oceną na innym ziarnie.
4. **Koszt** porównać ten sam przebieg przed i po zmianie. Zapisać czas publikacji, szczyt pamięci, liczbę par i trójkątów, rozmiar migawki oraz p95 katalogu, profilu i mapy. Przy przekroczeniu limitów najpierw podzielić obliczenia według tygodnia. Nie zakładać, że wynik dla 100 osób skaluje się na 10 000.
5. **AWS dev oddzielnie** sprawdzić zgodność Trino i Atheny, plan Step Functions, uprawnienia tras i S3, izolację odpowiedzi, ponowienia, aktywację i wycofanie do poprzedniego wydania. Zmiany tylko w `infra/envs/dev` zgodnie z [procedurą usuwania](terraform.md#usuwanie-dev), z asercjami planu, wymuszonym usuwaniem zasobów własnych tam, gdzie wspierane, i kontrolą płatnych pozostałości. Nie potrzeba nowej bazy do katalogu wyliczanego z wydania.

### Wynik weryfikacji lokalnej

Na referencyjnych 90 dniach, 100 osobach i 112 telefonach powstało 12 pełnych tygodni i 66 krawędzi liczonych tygodniowo. W 10 tygodniach wystąpiła jedna grupa 3–4 osób, w tym 7 kontynuacji. W dwóch tygodniach nie powstała żadna. Spośród 1200 obserwacji osoby w tygodniu 1164 pozostały bez grupy. Identyczny bilans otrzymaliśmy bez odrzucania tłumu. Mianowniki wszystkich 35 porównywalnych krawędzi zgodziły się z `pair_day`. Test z kontrolowanym tłumem i dwiema trójkami uzupełnia ten przypadek.

W pojedynczym pomiarze lokalnym obliczenia grafu po odczycie wejść zajęły około 26 ms. Migawki gob zajęły 226 263 600 B dla szczegółów i 3 078 729 B dla agregatu. Dla 20 prób w procesie HTTP p95 wyniosło około 10 µs dla katalogu, 32 µs dla tagów osoby i 36 ms dla tygodniowej analizy populacji z filtrem grupy. Wynik nie obejmuje sieci ani zimnego startu.

Powtórna publikacja dała ten sam SHA-256 pliku populacji. W końcowym pomiarze etapu publikacji na wspólnych wejściach wersja bazowa zajęła 32,95 s i 1,87 GB szczytowego RSS, a wersja z grupami 27,66 s i 1,75 GB. Plik populacji urósł o 120 693 B. Czas i pamięć w kolejnych próbach zmieniały się wraz z obciążeniem maszyny. Pojedyncze porównanie nie potwierdza przyspieszenia.

W kontrolowanym teście `TestLabeledGroups` dla każdego z dwóch ziaren wykryto wszystkie 90 oczekiwanych par bez fałszywych trafień. Przykład zawiera sześć rozłącznych grup, losowe pojedyncze kontakty i zatłoczone przejazdy. Test sprawdza poprawność na zadanych wzorcach. Otwarte pozostają kalibracja na niezależnie opisanych społecznościach oraz testy AWS dev. Generator populacji nie udostępnia niezależnych etykiet społeczności. Z samej liczby wykrytych grup nie można wyznaczyć precyzji ani czułości. Procedura odtworzenia znajduje się w [planie testów](testing.md#automatyczne-grupy-osób).

## Kolejne metody po odbiorze współobecności

- **Podobieństwo zachowań.** Wyprowadzić z wizyt i przejazdów tygodniowe cechy osób, m.in. częstość podróży, rytm godzinowy i regularność tras. Oddzielić braki od zer, normalizować cechy i porównać grupowanie hierarchiczne z prostym punktem odniesienia. Pokazywać cechy wyróżniające grupę. Testować osoby o podobnym rytmie bez wspólnych epizodów.
- **Powtarzalne wzorce.** Zliczać częste kombinacje rejonu lub wspólnego POI, pory i typu dnia na odrębnych osobach i dniach. Odrzucać redundantne wzorce. Nie porównywać lokalnych `place_id` między telefonami. Testować wiele członkostw i osoby odwiedzające to samo miejsce o różnych porach.
- Obie metody dostają własny `kind`, wersję i dowody w kolejnej wersji kontraktu. Wykorzystują wspólny katalog, historię, profile i filtr. Ręczne przypisania i edycja nazw wymagają osobnej decyzji o zapisie zmian między wydaniami.
