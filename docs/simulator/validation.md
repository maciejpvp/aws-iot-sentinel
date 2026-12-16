# Od fizycznego telefonu do pomiaru · kontrola realizmu

> **Archiwum projektu generatora po MVP.** Dokument opisuje opcjonalny wariant syntetyczny z własną geografią i strefą czasową. W [aktualnym projekcie AWS](../../README.md) używamy OpenStreetMap i gotowych danych w S3 Raw. Te założenia nie są wymaganiami wdrożenia.

[Symulator](README.md) · [Plan dnia](day.md) · [Format wyjściowy](../pipeline.md)

## 1. Dwie trajektorie i trzy zegary

Pozycja osoby, urządzenia i odczyt odbiornika mogą się różnić. Właściciel może wrócić do domu bez telefonu. Odbiornik może wciąż działać w biurze, a system dostawy może wysłać te odczyty dopiero następnego dnia.

| Stan | Co dzieje się ze śladem | Co trafia do kolejki |
|---|---|---|
| Niesiony telefon | Podąża za osobą lub pojazdem | Zaszumione próbki |
| Odłożony | Zostaje w miejscu odłożenia do fizycznego odbioru | Próbki nieruchomego urządzenia z dryfem |
| Brak pozycji GPS | Rzeczywista trajektoria trwa dalej | Brak próbki w tej chwili |
| Brak sieci | Odbiornik nadal może działać | Pomiary w lokalnej kolejce z oryginalnym czasem |
| Rozładowanie | Urządzenie fizycznie pozostaje w świecie | Brak nowych odczytów do uruchomienia |

Stan noszenia, zasilania, GPS i łączności to oddzielne zmienne. Odłożone urządzenie może być jednocześnie ładowane i pozbawione sieci. Odbiór wymaga, by osoba rzeczywiście do niego wróciła. Wyczerpanie baterii zależy od czasu i aktywności, ładowanie od dostępności ładowarki. W eksperymentach izolujących interwał próbkowania zamrażamy harmonogram zasilania.

## 2. Dwa profile odbiornika

**Kontrolny** zachowuje [dotychczasową macierz testów](../demo.md). Dla promienia r68 każda oś ma niezależny szum normalny o odchyleniu r68 / √(−2 ln 0,32). Przy idealnej kalibracji, bez dodatkowych przesunięć i z dostatecznie dużą próbą, około 68% pozycji powinno leżeć w kole deklarowanej dokładności.

**Miejski** dodaje wolno zmieniające się przesunięcie, zależność od miejsca i utratę sygnału. Poniższe wartości są roboczymi ustawieniami eksperymentu, bez kalibracji na konkretnym urządzeniu.

| Otoczenie | Proponowany r68 | Czas korelacji dryfu | Dodatkowe zdarzenia |
|---|---|---|---|
| Park, otwarta ulica | 5–10 m | 20 s | Sporadyczne pojedyncze braki |
| Gęsta zabudowa | 10–30 m | 90 s | Podobny kierunek przesunięcia przy tej samej fasadzie |
| Wnętrze | 15–50 m | 180 s | Dłuższy brak pozycji lub pomiary blisko okna |
| Tunel | Brak pomiaru | — | Odzyskanie sygnału po wyjściu |

```text
dla telefonu zachowaj stan dryfu i zegar do kolejnej próbki
przesuń zegar o losowy odstęp z rozkładu wokół 15 s
odczytaj położenie fizyczne z odcinka urządzenia w tej chwili
ustal warunki z geometrii i stanu urządzenia
jeżeli brak zasilania lub sygnału, zapisz prywatną przyczynę braku i idź dalej
wyznacz deklarowany promień oraz odpowiadające mu odchylenie sigma
rho ← exp(−czas_od_ostatniej_aktualizacji / czas_korelacji)
dla każdej osi:
    dryf ← rho × poprzedni_dryf + √(1 − rho²) × losowanie_standardowe
    błąd ← sigma × (√0,6 × dryf + √0,4 × niezależne_losowanie_standardowe)
dodaj ewentualny wspólny błąd otoczenia i przelicz wynik na WGS84
zapisz zmierzony czas, współrzędne, promień i identyfikator telefonu
przy braku sieci przetrzymaj próbkę, po powrocie sieci opróżnij kolejkę
```

Wspólny błąd fasady może zbliżyć do siebie wskazania dwóch niezależnych urządzeń. Błąd dotyczy tylko odbiornika. Po dodaniu takiego przesunięcia trzeba zmierzyć pokrycie r68 ponownie. Nie przyciągamy zaszumionych punktów do ulic ani nie usuwamy pozornych przejść przez ściany.

Czas pomiaru i faktyczna chwila dostawy w świecie są oddzielne. Do tego dochodzi rzeczywista chwila wysłania eksperymentu do AWS. Warstwa transportowa dodaje run_id i batch_id zgodnie z [kontraktem Raw](../data.md). Żadna etykieta typu indoor, tram, friend lub sleeping nie trafia do detektora.

## 3. Jak sprawdzić, czy świat jest wiarygodny

### Spójność fizyczna · błędy blokujące eksport

| Kontrola | Oczekiwany rezultat |
|---|---|
| Przedziały osoby i telefonu | Każdy moment obserwacji ma dokładnie jeden stan fizyczny danej jednostki. Koniec odcinka łączy się z początkiem kolejnego w granicy tolerancji numerycznej. |
| Geometria | Każdy odcinek podróży przebiega po dozwolonej geometrii. Przekroczenie rzeki następuje na przeprawie. |
| Pojazdy | Brak dwóch kierowców tego samego auta naraz, wejść po odjeździe i przekroczonej pojemności. |
| Aktywności | Zrealizowane spotkanie ma wspólny przedział obecności. Zakup wymaga czynnego lokalu i obecnego uczestnika. |
| Zasoby | Rower zostawiony w pracy nie pojawia się rano pod domem. Odbiór telefonu wymaga powrotu do urządzenia. |
| Granice czasu | Sen, zmiany nocne i kursy przechodzą przez północ. Dzień 29 marca 2026 w Warszawie ma 1380 minut. |
| Powtarzalność | Ten sam świat, wersja i ziarna odtwarzają te same uporządkowane ślady. Zmiana odbiornika nie wpływa na stan świata. |

### Kalibracja statystyczna · sygnały do zbadania

Jeden poprawny dziennik nie gwarantuje prawidłowych rozkładów. Raportujemy osobno różnice między osobami i zmienność tej samej osoby w kolejnych tygodniach.

| Co mierzyć na truth | Co może ujawnić problem |
|---|---|
| Dobowy czas snu, pracy, obowiązków, podróży i czasu wolnego według typu dnia | Wszyscy śpią tyle samo, niemożliwe sumy albo niemal brak czasu wolnego |
| Liczba wyjść i podróży na osobodzień, także dni bez podróży | Generator wymusza aktywność wszystkich każdego dnia |
| Histogram rozpoczęć w odstępach 15 min i rozrzut godzin wyjścia tej samej osoby | Sztuczne piki o pełnej godzinie albo brak rytmu w obrębie osoby |
| Dystans po sieci, czas od drzwi do drzwi, oczekiwanie, przesiadki, udział środka transportu | Długie spacery mimo dostępnego tramwaju albo teleportacja między liniami |
| Liczba unikalnych miejsc po 1, 7, 28 i 84 dniach, udział trzech najczęstszych | Każdy sklep losowany od nowa lub brak eksploracji |
| Udział głównej trasy w obrębie tej samej pary miejsc, reakcja na objazd | Zawsze jedna droga albo identyczne prawdopodobieństwo wszystkich wariantów |
| Odsetek przyjętych i odwołanych zaproszeń, powtarzalność kontaktów, przypadkowe wspólne kursy | Wszystkie kontakty są planowane albo żadne spotkanie nie dochodzi do skutku |
| Rozkład luk, pokrycie r68 i autokorelacja błędu osobno dla otoczeń | Identyczna jakość w mieszkaniu i parku lub całodzienne idealne ślady |

### Dane odniesienia i procedura

- Do struktury czasu wykorzystać [GUS, Dobowy budżet czasu ludności w 2023 r.](https://stat.gov.pl/obszary-tematyczne/warunki-zycia/dochody-wydatki-i-warunki-zycia-ludnosci/dobowy-budzet-czasu-ludnosci-w-2023r-%2C35%2C1.html). Porównywać zgodne definicje czynności, okresy i grupy. Do budżetu sumujemy tylko główne aktywności, bez podwójnego liczenia równoległych.
- Cele podróży, dni robocze i weekendy, czasy oraz przesiadki porównać z [badaniem pilotażowym zachowań komunikacyjnych GUS](https://stat.gov.pl/files/gfx/portalinformacyjny/pl/defaultstronaopisowa/5851/1/1/raport_koncowy_badanie_pilotazowe_zachowan_komunikacyjnych.pdf). To starsze badanie o innym zakresie populacji. Nie narzucamy na jego podstawie współczesnej częstości pracy hybrydowej.
- Jedna podróż od aktywności do aktywności może składać się z dojścia, dwóch tramwajów i końcowego spaceru. Oddzielić podróże od etapów. Dla statystyk populacji uwzględniać również osoby, które nie wyszły z domu.
- Relacje, dryf GPS i częstość pozostawienia telefonu wymagają osobnych danych odniesienia. Do tego czasu raportować wyniki dla kilku wariantów tych parametrów. Nie określać ich mianem skalibrowanych.

```text
dla każdej miary zapisz definicję, jednostkę, populację odniesienia i źródło
uruchom proponowane 5 ziaren świata do kalibracji bez zdarzeń wymuszonych
zestaw medianę, p10, p90 i histogramy w porównywalnych grupach
dla udziałów pokaż różnicę w punktach procentowych, dla czasu różnicę w minutach
zmieniaj jedną rodzinę parametrów na raz i sprawdzaj pozostałe rozkłady
zamroź parametry i powtórz kontrolę na 5 nowych ziarnach
dopiero wtedy porównaj detektory na tych samych światach i różnych odbiornikach
```

Nie optymalizujemy symulatora pod wynik detektora. Osobno oceniamy wiarygodność świata, jakość odbiornika i działanie analityki. Na etapie projektu nie wykonano kalibracji ani uruchomień.

## 4. Minimalne eksperymenty porównawcze

| Zmieniamy wyłącznie | Co powinno pozostać takie samo | Co może się zmienić |
|---|---|---|
| GPS 15 s → 60 s | Fizyczna historia mieszkańców i urządzeń | Liczba próbek, wykrywalność krótkich wizyt |
| Opóźnienie kursu o 5 min | Plany i ślady sprzed awarii | Przesiadki wszystkich pasażerów, realizacja spotkania |
| Zamknięcie jednego mostu | Lokalizacje domów i pracy | Czas, droga, wybór środka i odwołane cele |
| Odłożenie telefonu bez powrotu po niego do końca dnia | Zaplanowane czynności osoby | Ślad urządzenia oraz ewentualne decyzje o późniejszym odbiorze |
| Zanik sieci przy działającym GPS | Pozycje i measured_ms | Czas dostawy, widoczność przy zamknięciu doby |
