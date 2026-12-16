# Geografia, gospodarstwa i relacje

> **Archiwum projektu generatora po MVP.** Dokument opisuje opcjonalny wariant syntetyczny z własną geografią i strefą czasową. W [aktualnym projekcie AWS](../../README.md) używamy OpenStreetMap i gotowych danych w S3 Raw. Te założenia nie są wymaganiami wdrożenia.

[Symulator](README.md) · [Plan dnia](day.md) · [Kontrola](validation.md)

## 1. Dzielnica, która wpływa na decyzje

![Schemat dzielnicy z rzeką, mostami i dwiema liniami tramwajowymi](district.svg)

Schemat pokazuje układ funkcjonalny. Dokładne ulice, wejścia i przystanki powstają z ziarna. Umowny początek w środku dzielnicy, x od −3200 do 3200 m na wschód, y od −2400 do 2400 m na północ. Podkład mapy 2D zawiera publiczną geometrię dzielnicy. Pojemności, funkcje prywatne i przydziały pozostają w świecie symulatora.

| Obszar | Co generujemy | Jak wpływa na mobilność |
|---|---|---|
| Zachód | Osiedla, szkoła i drobne usługi, krótkie dojścia do przystanków | Wiele niezależnych osób ma podobny początek podróży |
| Centrum | Gęsta zabudowa mieszana, biura nad lokalami, węzeł przesiadkowy | Jeden adres może oznaczać dom, pracę i zakupy różnych osób |
| Północny wschód | Zakład zmianowy, duży pracodawca i parking | Skupiska przyjazdów przed zmianą i odjazdów po niej |
| Południe | Teren rekreacyjny, market, zabudowa o niższej gęstości | Dłuższe podróże i więcej celów w weekendy |
| Rzeka i obrzeża | Dwa mosty drogowe, tory na północnym, kładka pieszo-rowerowa oraz bramy wyjazdowe | Różnica między odległością w linii prostej a faktyczną drogą |

### Pseudokod generatora

```text
zarezerwuj geometrię rzeki, parku i przepraw
połącz bramy, mosty i główne centra ulicami o ustalonej hierarchii
podziel dostępne obszary na kwartały, orientując je według najbliższych ulic
w centrum proponuj krótsze kwartały 80–140 m, na obrzeżach 150–250 m
przesuń część węzłów i usuń wybrane połączenia, zachowując dostęp pieszy
podziel ulice na odcinki na prawdziwych skrzyżowaniach
dodaj chodniki, przejścia, drogi rowerowe i ograniczenia kierunkowe
poprowadź linie po torach, dodaj perony, dojścia i rozkłady obu kierunków
podziel kwartały na działki i wyznacz obrysy budynków bez kolizji z ulicą, wodą i parkiem
dla każdego budynku:
    wybierz funkcje według strefy, dostępności i pozostałej wymaganej pojemności
    dodaj lokale, godziny otwarcia, wejścia piesze i ewentualny parking
    podłącz wejście do osiągalnego odcinka chodnika po tej samej stronie ulicy
sprawdź pojemności, osiągalność, czasy przejść i istnienie tras alternatywnych
jeśli walidacja zawodzi, napraw lokalne połączenie lub zgłoś wadliwe ziarno
```

Przecięcie geometrii nad tunelem nie tworzy skrzyżowania. Przystanki po przeciwnych stronach ulicy wymagają dojścia do przejścia. Zablokowany most zamyka tylko odcinki wymienione w zdarzeniu. Podróż poza granicę dzielnicy biegnie przez konkretną bramę i uproszczony odcinek zewnętrzny o określonym czasie. Telefon może raportować poza kadrem. Nie zamrażamy go na granicy mapy.

### Kontrakt przestrzenny

| Obiekt | Klucz | Minimalne pola poza kluczem |
|---|---|---|
| Węzeł | node_id | x_m, y_m, level, kind |
| Odcinek skierowany | edge_id | from_node, to_node, polyline_xy_m, length_m, modes, speed_limit_mps, calendar_id |
| Budynek | building_id | footprint_xy_m, entrance_node_ids |
| Lokal | venue_id | building_id, entrance_node_id, kind, floor, capacity, hours_id |
| Kurs | service_trip_id | line_id, direction, service_date, vehicle_id, stop_times, capacity |

Identyfikatory są ciągami znaków. Geometria to listy par liczb w metrach, prędkości to liczby rzeczywiste. Pojemności i piętra to liczby całkowite. Każdy peron ma własny węzeł. Godziny otwarcia obejmują wyjątki datowane i przedziały przez północ. Czas przyjazdu i odjazdu jest przechowywany osobno.

```json
{
  "building_id": "B204",
  "entrance_node_ids": ["N81", "N82"],
  "venues": [
    {"venue_id": "shop-4", "kind": "groceries", "entrance_node_id": "N81",
     "floor": 0, "capacity": 35, "hours_id": "retail-A"},
    {"venue_id": "office-12", "kind": "office", "entrance_node_id": "N82",
     "floor": 2, "capacity": 24, "hours_id": "office-A"}
  ]
}
```

Przykład pokazuje fragment obiektu. Piętro może wpływać na odbiór GPS, ale nie występuje w obserwacji. Lokal i budynek mają różne identyfikatory.

## 2. Najpierw gospodarstwa, potem osoby

Przykładowy wariant dokładnie 100 obserwowanych osób w 52 gospodarstwach. To kontrolowany skład próby, bez założenia reprezentatywności.

| Liczba obserwowanych osób w gospodarstwie | Gospodarstwa | Osoby |
|---:|---:|---:|
| 1 | 20 | 20 |
| 2 | 20 | 40 |
| 3 | 8 | 24 |
| 4 | 4 | 16 |
| **Razem** | **52** | **100** |

Gospodarstwo może oznaczać partnerów, rodzinę albo współlokatorów. Osoby współdzielą lokal i niektóre zasoby. Modelujemy też obowiązki wobec osób spoza próby, np. odbiór dziecka ze szkoły, bez tworzenia dodatkowego telefonu. Wspólny adres budynku nie implikuje wspólnego gospodarstwa.

```text
przydziel gospodarstwom mieszkania zgodne z liczbą lokatorów
wylosuj wspólne zasoby, miejsce parkowania i odpowiedzialność za zakupy
utwórz osoby i rozdziel bez zwracania miejsca w grupach aktywności
dla osoby wymagającej stałego miejsca pracy:
    wybierz dostępne stanowiska zgodne z rolą i zmianą
    oszacuj czas podróży po sieci przy faktycznie dostępnych środkach
    wylosuj pracodawcę z wagą wolnych miejsc i preferencji czasu dojazdu
    zarezerwuj stanowisko i przypisz osobę do zespołu oraz grafiku
sprawdź obsadę, dojazdy na pierwszą zmianę i powroty po ostatnim kursie
jeśli przydział jest niewykonalny, zamień stanowiska lub ponów dopasowanie
```

Zachowujemy wariant bazowy z [planu eksperymentu](../demo.md). Liczności 45, 20, 15, 10 i 10 opisują sposób organizacji pracy. Osoby bez stałego miejsca obejmują m.in. mobilne usługi i osoby bez aktywności zawodowej. Praca z domu nie wymaga dodatkowego biura. Role dobieramy przed szczegółami dnia. Preferencje i cechy losujemy warunkowo.

| Trwałe przez wiele tygodni | Zmienne z dnia na dzień | Stan przenoszony w czasie |
|---|---|---|
| Tempo chodzenia, tolerancja przesiadek, preferencja znanej drogi | Pogoda, spóźnienie, spontaniczne zaproszenie | Aktualne położenie, rower i samochód |
| Typ grafiku, potrzeba snu, poranny rytuał | Zastępstwo, zdalny dzień, krótsze zakupy | Zmęczenie, zapasy, ostatnia wizyta |
| Ulubione lokale, członkostwo w grupach | Odwołane spotkanie, remont | Pamięć rzeczywistych czasów podróży |

```json
{
  "person_id": "person-J", "display_name": "Jones",
  "household_id": "H12", "home_venue_id": "flat-32",
  "work": {"team_id": "team-7", "venue_id": "office-8", "schedule": "hybrid"},
  "traits": {"walk_mps": 1.32, "morning_min": 46, "habit_weight_min": 4},
  "assets": ["bike-J", "shared-car-H12"],
  "device_id": "p017"
}
```

Nazwy i powiązania są prywatne. Zmiana pracy, przeprowadzka i wymiana urządzenia zamykają poprzedni przedział obowiązywania i otwierają nowy. Nie modyfikują historycznych odcinków.

## 3. Sieć relacji i wspólne zamiary

Najpierw tworzymy grupy. Gospodarstwo daje wspólne obowiązki, zespół daje wspólne terminy, klub daje cykliczne zajęcia. Następnie tworzymy wybrane znajomości w grupach i między grupami. Współpracownicy nie muszą umawiać się prywatnie. Ten sam duet może łączyć kilka typów relacji.

```text
dla każdej osoby wylosuj indywidualny budżet kontaktów w tygodniu
dodaj członkostwa w gospodarstwie, zespole i opcjonalnych grupach
twórz kandydatów na znajomości z grup, znajomych znajomych i spoza tych kręgów
dla każdej uporządkowanej pary kandydatów:
    oceń wspólne zainteresowania, koszt dojazdu i dostępność obu osób
    losuj istnienie więzi z uwzględnieniem budżetów obu stron
    zapisz rodzaj więzi, początek, preferowaną częstotliwość i ostatni kontakt
w kolejnych tygodniach twórz propozycje spotkań, także dla całych grup
```

Losowanie więzi raz na parę eliminuje dwa niezależne wyniki dla tej samej znajomości. Inicjatywa zaproszenia może być asymetryczna. Rzadkie spotkania są możliwe między bliskimi osobami pracującymi na różnych zmianach. Ludzie korzystający codziennie z jednego przystanku mogą się w ogóle nie znać.

### Cztery niezależne fakty w truth

| Fakt | Źródło | Przykład |
|---|---|---|
| Istnieje relacja | Okres obowiązywania więzi lub członkostwa | Znajomi od tygodnia 5 |
| Był wspólny zamiar | Przyjęte zaproszenie z event_id | Oboje potwierdzili zakupy |
| Doszło do spotkania | Wspólna realizacja aktywności po dotarciu | Oboje uczestniczyli przez 14 min |
| Wystąpiła fizyczna bliskość | Nakładające się odcinki rzeczywistych śladów lub wspólny kurs | Dwoje nieznajomych jechało jednym wagonem |

Wyznaczamy te fakty przed zaszumieniem. Dla par spoza zaproszeń zachowujemy również przypadkowe przecięcia. Symulator przechowuje skład pojazdu, uczestników zdarzeń i przedziały obecności. Nie wymaga zapisu każdej pary co sekundę. Oceniając epizod można odtworzyć dystans z rzeczywistych odcinków i osobno sprawdzić istnienie relacji.
