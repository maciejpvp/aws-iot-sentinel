# Co agregator odtwarza i prognozuje z historii GPS

[Projekt](../README.md) · [Rekonstrukcja](processing.md) · [Demo](demo.md)

Agregator buduje obraz obserwowanej populacji z danych Clean. Nie zna listy mieszkańców, ich planów ani zamiarów. Dla każdego wyniku zapisuje dzień, granicę dostępności danych, wersję reguł i liczność próby. Podkład OSM nie dostarcza etykiet do uczenia.

## 1. Ruch obserwowanej populacji

Przyjmujemy siatkę kwadratów 250 m w lokalnym układzie metrycznym. To konfigurowalny parametr agregacji, niezależny od powiększenia mapy. Jednostką jest obserwowane urządzenie. Sto telefonów demonstracyjnych nie stanowi próby reprezentatywnej Nowego Jorku.

```text
dla każdej minuty i telefonu:
    uwzględnij tylko wiarygodne pomiary dostępne do chwili odcięcia
    wybierz jeden punkt najbliższy środkowi minuty
    jeśli brak punktu, oznacz minutę jako nieobserwowaną
    przypisz punkt do jednej komórki siatki
dla każdej godziny UTC oraz komórki:
    policz unikalne urządzenia i sumę obserwowanych urządzeniominut
    zapisz też liczbę urządzeń obserwowanych w całym obszarze w tej godzinie
dla kolejnych wizyt różnych miejsc:
    policz przepływy między komórkami początku i końca podróży
```

Miejsce M3 u dwóch telefonów nie musi oznaczać tej samej lokalizacji. Do sumowania służą wspólne komórki. Liczba unikalnych telefonów dla dzielnicy wymaga ponownego zliczenia po identyfikatorze, bez sumowania unikalności z komórek.

## 2. Następny cel telefonu

W obliczeniach wsadowych odtwarzamy chwile decyzji na podstawie historii. Punkt prognozy to pierwsza chwila dostępności danych potwierdzających co najmniej pięć minut poza strefą miejsca. Prognozujemy następne miejsce pobytu. Pomijamy odcinki, dla których kolejna wizyta rozpoczęła się przed decyzją, i raportujemy ich liczbę. Etykieta celu powstaje po zakończeniu obserwacji. Nie służy do ustalenia bieżącej pozycji.

```text
zablokuj wersję miejsc znanych przed chwilą decyzji
wybierz wcześniejsze zakończone przejścia tego telefonu dostępne w tej chwili
spróbuj kolejno grup:
    miejsce źródłowe + dzień tygodnia + trzygodzinne okno lokalne
    miejsce źródłowe + dzień roboczy lub weekend
    miejsce źródłowe
wybierz pierwszą grupę z co najmniej 5 historycznymi przejściami
jeśli brak grupy, zapisz insufficient_data
inaczej uszereguj cele według liczby przejść, przy remisie według identyfikatora
dla maksymalnie trzech celów pokaż udział we wszystkich przejściach grupy
```

Przykład dla p017 w chwili potwierdzenia wyjścia. Udziały są częstościami historycznymi. Nie informują o pewności zamiarów osoby.

```json
{
  "phone_id": "p017", "decision_ms": 1772453100000,
  "from_place_id": "M3", "model": "transitions-v1",
  "context": "origin_weekday_group", "sample_count": 10,
  "candidates": [
    {"place_id": "M8", "count": 7, "share": 0.7},
    {"place_id": "M5", "count": 2, "share": 0.2},
    {"place_id": "M2", "count": 1, "share": 0.1}
  ]
}
```

## 3. Prognoza aktywności populacji

Przed początkiem kolejnej doby prognozujemy urządzeniominuty w każdej komórce i godzinie na podstawie mediany z ostatnich czterech takich samych dni tygodnia i godzin lokalnych. Wymagamy trzech porównywalnych okien. Odróżniamy zero aktywności przy dostępnym pokryciu od braku danych. Przy zmianie czasu pomijamy nieistniejącą godzinę i rozróżniamy powtórzone godziny według przesunięcia UTC. Wynik porównujemy z wartością sprzed tygodnia.

## 4. Ocena chronologiczna

- Tygodnie 1–8 budują historię, 9–10 służą do kalibracji, 11–12 do testu. Przed testem zamrażamy reguły i parametry. Statystyki mogą rosnąć wyłącznie o zdarzenia już dostępne przed kolejną decyzją.
- Dla prognoz w ciągu dnia używamy measured_ms i available_ms nie późniejszych od decyzji. Nie wykorzystujemy podsumowania całej trwającej doby. Zestaw testowy musi mieć odpowiednio dokładne czasy dostaw. Plik przykładowy z [opisu wejścia](pipeline.md) widoczny następnego dnia służy wyłącznie do testu konwersji. Prognoza powyżej ilustruje oddzielny wariant szybkiej dostawy.
- Dla celu liczymy trafność top-1 i top-3, udział udzielonych odpowiedzi i odsetek nowych celów. Nowy cel liczy się jako chybienie wcześniejszego rankingu. Model odniesienia wybiera najczęstszy cel telefonu bez kontekstu. Bez truth mierzymy zgodność z następną rozpoznaną wizytą. Z truth osobno oceniamy trafność względem faktycznego celu.
- Dla populacji liczymy średni bezwzględny błąd w urządzeniominutach na komórkę i godzinę oraz udział okien z prognozą. Porównujemy modele na tych samych oknach i pokazujemy pokrycie danych.
