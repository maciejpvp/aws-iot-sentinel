# Jak plan dnia zmienia się w rzeczywistą trasę

> **Archiwum projektu generatora po MVP.** Dokument opisuje opcjonalny wariant syntetyczny z własną geografią i strefą czasową. W [aktualnym projekcie AWS](../../README.md) używamy OpenStreetMap i gotowych danych w S3 Raw. Te założenia nie są wymaganiami wdrożenia.

[Symulator](README.md) · [Świat](world.md) · [Pomiar i testy](validation.md)

## 1. Kalendarz zamiast losowania celu co kwadrans

Grafik pracy, przyjęte zaproszenia i obowiązki domowe wyznaczają ramy. W wolnych przedziałach osoba może wykonać zakupy, trening lub wizytę u znajomych. **Pozostanie na miejscu jest dopuszczalną decyzją.** Plan zapisujemy oddzielnie od wydarzeń, które rzeczywiście zaszły.

| Mechanizm | Reguła początkowa | Skutek widoczny w wielu dniach |
|---|---|---|
| Praca regularna | Godzina rozpoczęcia zespołu, indywidualne okno elastyczności i bufor dojazdu | Podobne godziny, różne wyjścia przy innym środku transportu |
| Hybryda | Zespół ma wspólne dni w biurze, pracownik może dołożyć dzień według obowiązków | Część współpracowników spotyka się cyklicznie |
| Zmiany | Powtarzalny grafik zespołu z datą początku cyklu, np. 2 dzienne, 2 nocne, 4 wolne | Początek cyklu przesuwa się względem dni tygodnia |
| Dom | Dzień pracy ma bloki zajętości mimo braku dojazdu | Zakupy w przerwie lub po zakończeniu pracy |
| Praca mobilna | Lista zleceń z oknami przyjazdu, dobór kolejności według drogi | Częste krótkie wizyty bez stałego biura |
| Dzień wolny | Sen, obowiązki, wizyty, pogoda i dostępność innych osób | Brak konieczności codziennego wyjazdu |

Parametry są propozycją. Losujemy osobną stałą preferencję osoby i mniejszą odchyłkę dnia. Przykładowo poranny rytuał Jonesa trwa zwykle 46 minut. Dzienne odchylenie w minutach może być sumą 0,5 odchylenia z wczoraj i nowej zmiany z rozkładu normalnego o odchyleniu 4 min. Przyciąć czas rytuału do 20–90 min. Daje to serie podobnych poranków. Wspólne spóźnienia mogą wynikać z awarii tramwaju lub pogody.

### Budowa planu

```text
dla kolejnych 7 dni zachowaj już rozpoczęte czynności i przyjęte zobowiązania
wstaw zmiany pracy, dni wolne, urlopy i uzgodnione obowiązki domowe
zapytaj planer o spodziewaną drogę od drzwi do drzwi na wymaganą godzinę
wyjście_docelowe ← początek pracy − czas dojazdu − zapas osoby
pobudka_docelowa ← wyjście_docelowe − przewidywane przygotowanie
dopasuj blok snu do końca poprzedniej zmiany i rzeczywistego powrotu
w chwili pobudki uwzględnij zmęczenie i odchylenie dnia
jeśli czas jest za krótki, usuń opcjonalne czynności, przelicz drogę lub zapisz spóźnienie
po uzgodnieniu planów gospodarstwa dodaj spotkania i potrzeby opcjonalne
przy każdym opóźnieniu przelicz tylko zagrożoną część przyszłego planu
```

Dla pracy od 08:00, dojazdu 32 min i zapasu 8 min wyjście docelowe wypada o 07:20, a pobudka o 06:34. Rzeczywista pobudka o 06:41 i przygotowanie przez 48 min dają wyjście o 07:29. Dalszy czas zależy od następnego dostępnego kursu. Dla zmiany nocnej planujemy sen względem końca pracy, także gdy jest to środek dnia.

### Dlaczego akurat dziś zakupy

Zapas jest własnością gospodarstwa. Na początek mierzymy go w porcjach. Zużycie zależy od liczby osób faktycznie jedzących w domu. Niski stan zwiększa pilność zakupu. Po realizacji przez jedną osobę usuwamy równoległy zamiar drugiej.

```text
po posiłku zmniejsz zapas o liczbę zużytych porcji
jeżeli zapas nie wystarczy do kolejnej dogodnej okazji:
    dla dostępnych domowników i sklepów:
        policz dodatkowy czas względem bezpośredniego powrotu
        sprawdź otwarcie przez planowany czas wizyty, zakupy i drogę dalej
        uwzględnij znajomość sklepu, obciążenie bagażem i dostęp do pojazdu
    zarezerwuj zadanie dla jednego domownika lub oznacz brak wykonalnej opcji
po rzeczywistym zakupie zwiększ zapas, przy zamknięciu sklepu zachowaj potrzebę
```

Przykład. Zostały 3 porcje, potrzeba 5. Sklep po drodze wydłuża powrót o 12 min, sklep bliżej domu wymaga osobnego wyjścia na 25 min. Pierwszy może wygrać mimo większej odległości od domu. Samo wejście do sklepu nie uzupełnia zapasu.

## 2. Spotkanie jako wspólny obiekt

Zaproszenie zawiera jedno miejsce, dopuszczalne okno i najpóźniejszy koniec. Każdy uczestnik sprawdza realny dojazd, możliwość opuszczenia poprzedniej aktywności i dotarcie na kolejne zobowiązanie. Dla grupy zapisujemy minimalną liczbę osób oraz osoby wymagane.

```json
{
  "event_id": "meet-31", "kind": "shared_errand",
  "venue_id": "shop-4", "required": ["person-J", "person-A"],
  "accepted": ["person-J", "person-A"],
  "local_date": "2026-03-05", "timezone": "Europe/Warsaw",
  "earliest_start": "17:20", "latest_start": "17:28",
  "latest_finish": "17:42", "min_duration_min": 12,
  "status": "agreed", "plan_version": 1
}
```

```text
wyznacz część wspólną okien uczestników po uwzględnieniu dojazdu i powrotu
jeśli brak wykonalnego terminu: zaproponuj inne miejsce lub odrzuć
po potwierdzeniu zarezerwuj ten sam event_id we wszystkich kalendarzach
po przyjściu każdej osoby sprawdź liczbę obecnych i godziny otwarcia
jeżeli komplet jest na miejscu i pozostał minimalny czas: rozpocznij spotkanie
jeżeli upłynął termin: zwolnij rezerwacje i uruchom indywidualne plany zastępcze
po zakończeniu zapisz faktycznych uczestników oraz wspólny przedział
```

### Dwa wykonania tego samego planu

| Czas lokalny | Przebieg A | Przebieg B |
|---|---|---|
| 16:55 | Deszcz. Jones zostawia rower pod biurem. | Tak samo. |
| 17:01 | Jones dochodzi na peron po odjeździe kursu 17:00. | Tak samo. |
| 17:08 | Wsiada do następnego tramwaju. | Wsiada do tego samego kursu. |
| 17:18 | Alysa dociera do sklepu i czeka. | Alysa dociera do sklepu i czeka. |
| 17:22 | Jones wysiada po 14 min jazdy. | Tramwaj stoi przez 5 min na odcinku objętym awarią. |
| 17:26 | Jones dociera po 4 min pieszo. Zaczynają zakupy. | Jones nadal jedzie. |
| 17:28 | Trwają wspólne zakupy. | Alysa przestaje czekać i wchodzi sama. |
| 17:31 | Nadal są razem. | Jones dociera pod sklep, dostaje informację o odwołaniu i rusza dalej. |
| 17:40 | Koniec wspólnych zakupów po 14 min. | Brak wspólnej aktywności. Możliwa chwilowa bliskość GPS. |

W obu wykonaniach rower pozostaje pod biurem do odbioru. W B awaria dotyczy wszystkich pasażerów kursu. Zdarzenie o 17:28 zmienia stan spotkania, a nie istnienie znajomości. W tym przykładzie Jones nie kupuje niczego w B. Plan następnego dnia uwzględnia brak uzupełnienia zapasów.

```json
{
  "event_id": "meet-31", "variant": "B", "status": "cancelled",
  "reason": "arrival_after_wait_limit", "actual_start_ms": null,
  "actual_end_ms": null, "actual_participants": [],
  "arrivals_local": {"person-A": "17:18", "person-J": "17:31"},
  "fallbacks": {"person-A": "shop_alone", "person-J": "return_home"}
}
```

## 3. Wybór środka i trasy

Wejście to już znany cel, aktualna chwila, pozycje zasobów i informacje dostępne mieszkańcowi. Rozważamy np. spacer, rower, samochód, dojście z tramwajem i przesiadkę. Samochód trzeba mieć w bieżącym miejscu i zarezerwować na czas użycia. Kierowca uwzględnia parking i ostatni odcinek pieszy. Osoba może pojechać z inną tylko w ramach uzgodnionego wspólnego przejazdu.

```text
dla każdego dostępnego środka lub łańcucha środków:
    wyszukaj do 3 różnych tras, uwzględniając czas wejścia na odcinek
    dla chodników, dróg i roweru zastosuj A* z dolną granicą czasu do celu
    dla tramwaju przeglądaj osiągalne odjazdy i przesiadki po dojściu na peron
    usuń warianty zamknięte, niewykonalne lub niemal identyczne
    wyceń każdą trasę w równoważnych minutach
jeśli brak tras: poczekaj, zmień cel opcjonalny albo zapisz nieudaną podróż
wylosuj spośród wykonalnych opcji z preferencją niższego kosztu
zarezerwuj wymagane zasoby i zapisz planowane odcinki
```

Przykładowy koszt to czas jazdy + 1,3 × czas chodzenia + 1,6 × czas oczekiwania + 6 min za przesiadkę + koszt parkowania w minutach + kara za ryzyko spóźnienia + niedogodność pogodowa − premia za znaną trasę. Dla roweru uwzględnić jazdę tylko raz. Wagi są indywidualne. Najpierw porównujemy najlepsze opcje środków, następnie warianty wewnątrz wybranego środka. Duża liczba podobnych ulic nie powinna automatycznie zwiększyć udziału samochodów.

Przy koszcie C i najniższym koszcie Cmin waga wyboru wynosi exp(−(C−Cmin)/τ). Normalizujemy wagi przez ich sumę. Przy τ = 4 min i kosztach 24 oraz 28 minut udziały wynoszą około 73% i 27%. Po przejeździe aktualizujemy spodziewany czas tej trasy i pory, np. 80% dotychczasowej oceny i 20% nowej obserwacji. Nie ujawniamy agentowi przyszłych awarii.

## 4. Wykonanie ruchu

- **Pieszo.** Ruch po chodniku z zatrzymaniem na przejściu. Przy wspólnym spacerze grupa dobiera tempo do wolniejszej osoby i rozchodzi się po osiągnięciu osobnych celów.
- **Rower i auto.** Sprawdzać lokalizację pojazdu, kierunek ulicy i stan skrzyżowania. Prędkość zależy od odcinka, pory, obciążenia i pogody. Zatrzymanie lub parkowanie kończy się w rzeczywistym węźle.
- **Tramwaj.** Najpierw porusza się pojazd. Pasażerowie dziedziczą jego przemieszczenie od wejścia do wyjścia z własnym przesunięciem w wagonie. Zajętość z tła i osoby obserwowane współdzielą pojemność. Brak miejsca wymusza oczekiwanie albo nowy plan. Wejście tylko podczas postoju.
- **W budynku.** Od wejścia przechodzimy do strefy lokalu. Przy długim pobycie mogą wystąpić krótkie przejścia wewnętrzne. Postój osoby przy biurku nie wymaga ruchu telefonu leżącego na stole.
- **Objazd.** Zamknięcie odcinka blokuje nowe wjazdy. Osoby już na odcinku dojeżdżają do następnego bezpiecznego węzła. Planer przelicza dalszą drogę stamtąd.

### Format rzeczywistego śladu

Dla każdego odcinka zapisujemy przedział UTC, geometrię i czas dojścia do wierzchołków. Prędkość zmieniamy odcinkami, dodając punkty podczas rozpędzania i hamowania. Czekanie ma stałą pozycję i dodatni czas. Odcinek pasażera może odsyłać do śladu pojazdu. Poniżej 60 sekund spaceru o długości 78 m.

```json
{
  "segment_id": "walk-81", "entity_type": "person", "entity_id": "person-J",
  "mode": "walk", "start_ms": 1772431200000, "end_ms": 1772431260000,
  "vertices_xy_m": [[0, 0], [39, 0], [39, 39]],
  "offset_ms": [0, 30000, 60000], "vehicle_id": null
}
```

W 45. sekundzie osoba znajduje się w (39, 19,5) m w lokalnym układzie. Interpolacja odbywa się pomiędzy kolejnymi wierzchołkami. Połączenie początku z końcem w linii prostej przecięłoby narożnik budynku.
