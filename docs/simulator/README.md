# Symulator · jak powstaje 84 dni życia dzielnicy

> **Archiwum projektu generatora po MVP.** Dokument opisuje opcjonalny wariant syntetyczny z własną geografią i strefą czasową. W [aktualnym projekcie AWS](../../README.md) używamy OpenStreetMap i gotowych danych w S3 Raw. Te założenia nie są wymaganiami wdrożenia.

[Projekt](../../README.md) · [Miasto i ludzie](world.md) · [Plan dnia i ruch](day.md) · [Telefon i kontrola realizmu](validation.md)

**Najpierw symulujemy to, co zdarzyło się mieszkańcom. Dopiero potem odtwarzamy to, co mogły zarejestrować telefony.** Dzięki temu możemy zmienić jakość GPS bez zmiany pogody, spotkań, korków czy decyzji o wyjściu po zakupy.

Punktem wyjścia jest symulacja agentowa z planem aktywności, podobna koncepcyjnie do [MATSim](https://www.matsim.org/). Mieszkaniec ma potrzeby, obowiązki, zasoby i ograniczenia czasowe. Z nich wynikają podróże. W pierwszej wersji generator będzie własnym modułem w Go. Dokument opisuje model i pseudokod.

## Jeden przykład, który sprawdza cały mechanizm

Jones i Alysa kończą pracę w różnych budynkach. Umówili się na zakupy o 17:20. Pada deszcz, więc Jones zostawia rower pod biurem. Tramwaj odjeżdża chwilę przed jego przyjściem. Alysa może poczekać do 17:28. Jeśli Jones zdąży, spędzą razem kilkanaście minut. Jeśli nie, Alysa zrobi zakupy sama. Osoby jadące tym samym tramwajem nie otrzymają z tego powodu relacji w symulatorze.

W [szczegółowym przebiegu dnia](day.md) ten sam plan ma dwa możliwe zakończenia. Rozstrzygają go konkretne odjazdy i terminy. Od tego, czy doszło do zakupów, zależy również potrzeba wyjścia następnego dnia.

## Kolejność budowania świata

| Etap | Częstotliwość | Wejście | Wynik |
|---|---|---|---|
| 1. Geografia | Raz na świat | Rozmiar, bariery, układ dzielnicy | Sieć ulic i przystanków, budynki, wejścia, lokale |
| 2. Populacja | Raz, później zmiany datowane | Mieszkania, stanowiska, rozkłady cech | Gospodarstwa, osoby, przypisania urządzeń i zasobów |
| 3. Relacje | Stan trwały z historią | Dom, zakład, zespół, zainteresowania | Grupy i kontakty o różnej częstotliwości spotkań |
| 4. Kalendarz | Tydzień oraz korekty dobowe | Grafiki, potrzeby, zaproszenia | Aktywności z oknami czasu i priorytetami |
| 5. Ruch | W chwili zdarzenia | Plan, aktualne położenie, sieć, kursy | Faktyczne wejścia, przejazdy, oczekiwanie i niepowodzenia |
| 6. Urządzenie | Przy zmianie stanu | Ślad właściciela, pozostawienie, bateria | Niezależny ślad fizyczny telefonu |
| 7. Odbiornik | Średnio co 15 s | Ślad telefonu i warunki miejsca | Nieregularne pomiary GPS, luki i kolejka dostawy |

## Co zakładamy na start

- 100 syntetycznych osób z telefonami, 84 lokalne dni obserwacji, od 2 lutego do 26 kwietnia 2026 włącznie. Przed początkiem 14 dni rozgrzewki na potrzeby gospodarstw, pamięć tras i trwające zmiany. Próbki z rozgrzewki nie trafiają do zbioru analitycznego.
- Dzielnica ma też ruch w tle. Stu obserwowanych osób nie wystarczy do wiarygodnego zapełnienia sieci transportowej. Na początek tło opisują wspólne profile obciążenia odcinków i zajętości pojazdów. Nie generujemy dodatkowych identyfikatorów telefonów.
- Świat jest fikcyjny. Skład grup i parametry liczbowe poniżej to propozycje do kalibracji. Dla każdej wersji odnotujemy źródła, wartości przyjęte ręcznie i rozbieżności względem danych odniesienia.
- Rozróżniamy **przebieg naturalny** i **test kontrolowany**. W pierwszym spotkania wynikają z planów. W drugim możemy wprowadzić objazd, zmianę grafiku albo wspólne zaproszenie. Wymuszonych przypadków nie wliczamy do estymacji częstości takich zdarzeń w populacji.

### Konfiguracja prywatna

Rozszerzenie [konfiguracji przebiegu](../pipeline.md) po stronie symulatora. Parametry odbiornika i dostawy pozostają osobne. Identyfikator świata wiąże alternatywne warianty pomiaru. Każdy wariant wejścia do analityki ma własny run_id.

```json
{
  "world_id": "district-042",
  "world_version": "world-v1",
  "world_seed": 42,
  "scenario": "natural",
  "warmup_days": 14,
  "district": {"width_m": 6400, "height_m": 4800, "tram_lines": 2},
  "population": {"observed_people": 100, "households": 52},
  "events": {"weather_step_min": 60, "plan_horizon_days": 7},
  "motion": {"walk_mps": [0.9, 1.35, 1.8], "transfer_margin_s": 90},
  "receiver_profile": "urban"
}
```

Trójka prędkości to minimum, wartość najbardziej typowa i maksimum rozkładu trójkątnego dla stałej cechy osoby. Chwilowe tempo wynika z pośpiechu, grupy i warunków.

## Pseudokod główny

```text
utwórz kalendarz lokalny z dniami wolnymi i zmianą czasu
zbuduj sieć → sprawdź osiągalność → przydziel miejsca i zasoby
zbuduj gospodarstwa, zespoły i relacje
przygotuj pogodę, tło ruchu i kalendarz zmian infrastruktury
od początku rozgrzewki:
    wstaw do kolejki terminy pracy, odjazdy, potrzeby i zaproszenia
    dopóki najbliższe zdarzenie poprzedza koniec obserwacji:
        przesuń czas do chwili zdarzenia
        jeśli zdarzenie pochodzi z anulowanej wersji planu, pomiń je
        zastosuj zdarzenie do wspólnego stanu świata
        uzgodnij decyzje dotkniętych osób i zaktualizuj ich przyszłe zdarzenia
        zapisz ukończone odcinki, zdarzenia i przyczyny zmian planu
    utnij otwarte odcinki na granicy obserwacji i oznacz jako nieukończone
sprawdź ciągłość świata i zamroź jego wersję
dla każdego wybranego wariantu odbiornika:
    odczytaj ślady urządzeń od początku obserwacji
    wygeneruj próbki i dostawy, zachowując oddzielny ślad błędów
    porównaj statystyki z raportem kontrolnym
```

Przy remisach najpierw stosujemy zmiany dostępności sieci, potem przyjazdy i wysiadanie, wejścia do pojazdów, odjazdy i decyzje następcze. Wewnątrz klasy rozstrzyga czas zgłoszenia i stabilny identyfikator. Czas na osi symulacji jest UTC. Lokalny kalendarz wyznacza godziny pracy i kursy. Północ nie przerywa podróży, snu ani pracy.

**Losowość.** Każde losowanie ma klucz złożony z ziarna, nazwy mechanizmu, identyfikatora obiektu, daty i numeru decyzji. Pogoda zależy od strefy i godziny, preferencje od osoby, opóźnienie kursu od pojazdu i odcinka. Oddzielne ziarna odbiornika i dostawy chronią świat przed zmianą po przełączeniu próbkowania z 15 na 60 sekund. Warianty kontrolne zachowują te same klucze dla niezmienionych zdarzeń.

## Kolejność prototypowania

1. **Mapa i dostępność.** Obejrzeć sieć pieszą, skrzyżowania, przejścia przez rzekę i dostępność miejsc pracy ze wszystkich domów.
2. **Tydzień bez GPS.** Rozegrać tydzień 100 osób. Sprawdzić po trzy dzienniki gospodarstw, dojazdy, zakupy i zmiany nocne oraz wszystkie naruszenia ograniczeń.
3. **Dwanaście tygodni świata.** Zmierzyć rozkłady, powroty do miejsc, zmienność tras i wpływ wspólnego zdarzenia. Zamrozić ślady.
4. **Wiele odbiorników wirtualnych.** Wygenerować warianty GPS dla tego samego świata i potwierdzić, że różnią się tylko obserwacje.
