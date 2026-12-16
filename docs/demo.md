# Demo · od danych w S3 do zachowań i prognoz

[Projekt](../README.md) · [Dostawa](pipeline.md) · [Predykcja](prediction.md)

## Dane testowe

Najpierw sprawdzamy [lokalny przebieg na plikach](testing.md). W demonstracji AWS startujemy z gotową historią w S3 Raw. Wersja bazowa to 100 syntetycznych telefonów, 84 dni i około 15 s pomiędzy próbkami. Pozycje używają rzeczywistych współrzędnych WGS84 na obszarze Nowego Jorku. Trasy testowe można przygotować z wcześniej zapisanych linii na mapie OSM. Nie wymagamy generatora budynków, grafiku pojazdów ani modelu skrzyżowań.

Warianty mają wspólną konfigurację. Rozkłady podlegają kalibracji, poniższe wartości są propozycją. Gdy wczytujemy gotowe pliki, konfiguracja opisuje pochodzenie zestawu. Analityka otrzymuje wyłącznie obserwacje i metadane techniczne.

```json
{
  "fixture_id": "nyc-84d-01", "seed": 42,
  "area": {"name": "New York", "timezone": "America/New_York"},
  "start_local_date": "2026-02-02", "days": 84,
  "population": {"phones": 100, "night_shift_fraction": 0.15},
  "activities": {"morning_min": {"distribution": "triangular", "min": 20, "mode": 45, "max": 90}},
  "mobility": {"usual_route_share": 0.8},
  "social": {"weekly_meetings": [0, 3]},
  "gps": {"mean_interval_s": 15, "jitter_fraction": 0.3, "r68_m": 10},
  "delivery": {"late_fraction": 0.01, "delay_hours": [6, 48]}
}
```

Dane powinny zawierać dni robocze i wolne, pracę nocną, pracę z domu, zakupy po drodze, telefon zostawiony w biurze, zmianę rutyny i przerwy GPS. Dla pary Jones i Alysa zestawiamy powtarzalne przejazdy tą samą linią metra z epizodami współobecności poza transportem. Sprawdzamy też inne pary z tej linii. Żadna etykieta relacji nie trafia do Raw.

## Kolejność testów

1. **Format.** Trzy wiersze z b29a, powtórzenie i konflikt pod tym samym kluczem. Sprawdzić partycję Clean dla spóźnionego odczytu.
2. **Tydzień.** Pełne 100 urządzeń, pomiar kosztu, czasu, liczby plików i jakości agregacji. Powtórzenie nie zmienia wyniku.
3. **Pełna historia.** Zbudować dzienne profile, policzyć prognozy i porównać je z [modelami bazowymi](prediction.md). Dla testu prognozy w chwili wyjścia użyć partii o znanym czasie dostępności wewnątrz dnia.
4. **Odporność.** Zmieniać odstęp 5, 15, 30 lub 60 s oraz promień 5, 10, 25 lub 50 m na tych samych trasach. Raportować udział wstrzymanych odpowiedzi. Przy progu 30 m wariant 50 m może nie dać żadnej wiarygodnej wizyty.
5. **Transport.** Wysłanie próbki MQTT oraz porównanie wyniku Clean z odpowiadającym plikiem testowym. Osobno sprawdzić odrzucenie niezgodnego identyfikatora, błąd dostawy i ponowienia.

## Co ma pokazywać dashboard

Podstawowy widok to mapa uliczna OpenStreetMap, wybór zakresu czasu i panel wyników. Warstwa populacji pokazuje liczbę obserwowanych telefonów, urządzeniominuty, zmianę względem poprzedniego okresu i prognozę z oznaczeniem braków. Po wybraniu telefonu widoczne są ślad, promienie dokładności, miejsca, typowe godziny, epizody par i ranking kolejnych celów. Obserwacje, hipotezy i prognozy mają osobne oznaczenia. Prosty przełącznik truth działa wyłącznie przy obecności plików testowych ewaluatora.

Podkład ma widoczne oznaczenie [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Używamy dostawcy zgodnego z przeznaczeniem aplikacji albo własnego wyciągu OSM. [Zasady serwera kafelków OSM](https://operations.osmfoundation.org/policies/tiles/) wykluczają pobieranie z niego mapy do pracy offline.

## Warunki odbioru

- Bez dostępu do truth proces tworzy to samo wydanie analityczne. Z samych pięciu pól GPS nie potwierdzamy pobudki, zakupu, intencji ani relacji.
- Dane późniejsze nie zmieniają już zarejestrowanych prognoz. Korekta to nowe wydanie. Test porównuje pierwotny wynik z przeliczeniem ograniczonym do tych samych danych dostępnych przy decyzji.
- Raport zawiera top-1, top-3, pokrycie oraz błąd prognozy populacji na późniejszych dniach. Porównanie ma pokazać również sytuacje, w których prostszy model wygrywa.
- Z opcjonalną prawdą mierzymy F1 postojów i ruchu par, błąd lokalizacji domu i pracy, błąd godzin wyjścia, trafność tras i opóźnienie wykrycia zmiany. Dla postojów stosujemy dopasowanie 1:1, czasowe IoU co najmniej 0,5 i odległość do 50 m.
- Progi jakości zatwierdzamy przed odsłonięciem końcowego testu. Koszty i wyniki nie zostały jeszcze zmierzone.
