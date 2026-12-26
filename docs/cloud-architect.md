# AWS IoT Sentinel · 10 eksperymentów dla Cloud Architecta

[Roadmapa projektu](roadmap.md) · [Architektura](architecture.md) · [Testy](testing.md) · [Pomiary bazowe](aws-refactor.md)

Plan rozwija fazy 3–5 projektu w tymczasowym środowisku dev. Najpierw zmierz obecny przebieg i zabezpiecz ponowienia. Potem zautomatyzuj start, sprawdź zachowanie pod obciążeniem i podczas awarii. Na końcu porównaj koszt pełnego i przyrostowego przetwarzania.

**Pierwszy eksperyment.** Uruchom [lokalny przebieg od Raw do publikacji](testing.md#zintegrowane-wydanie-lokalne). Zachowaj parametry syntetycznego wejścia, liczniki, czasy etapów i identyfikator wersji kodu. Używaj tego samego zestawu do porównań przed zmianą i po niej.

Każdy krok ma osobne pole na wynik lokalny i odbiór w AWS. Możesz rozwijać kolejne kroki lokalnie, zanim uruchomisz płatne testy. Po eksperymencie zapisz krótko hipotezę, wynik, wybrany wariant i warunek, przy którym warto zmienić decyzję.

## I. Pomiar i bezpieczne ponowienia

### 1. Obserwowalność i cele jakości usługi

**Pytanie.** Jak wykryć, że system przestał dostarczać świeże wyniki, mimo że żadne zadanie nie zgłosiło błędu?

- Rozszerz [alarmy wejścia](../infra/modules/observability/alarms.tf) i [workflow](../infra/modules/workflow/main.tf). Dodaj czas oczekiwania Batch, czas etapów, bilans rekordów, wiek wydania, błędy API i p95 odpowiedzi do jednego widoku CloudWatch.
- Powiąż logi przez `run_id`, `release_id` i `attempt_id`. Ogranicz wymiary metryk do stałych kategorii, np. etapu i wyniku. Pomiń surowe ślady GPS.
- Dla każdego wskaźnika (SLI) zapisz cel (SLO) i okno pomiaru. Zacznij od wykrycia nieudanego wykonania w 5 minut. Alarm braku publikacji włączaj tylko w oknie oczekiwanego przebiegu. Skieruj alarmy do jednego tematu SNS.

**Koszt i złożoność.** Niski koszt, średnia złożoność. Zacznij od metryk usług. Dodawaj własne tylko wtedy, gdy pomagają podjąć decyzję.

- [x] **Lokalnie** — [bilans, korelacja logów, plany alarmów i pomiar porównawczy](observability.md).
- [ ] **AWS dev** — odróżnij awarię, timeout i brak zaplanowanego wyniku. Zmierz czas do powiadomienia.

### 2. Idempotencja, ponowienia i odzyskiwanie wykonania

**Pytanie.** Skąd wiadomo, czy operację trzeba powtórzyć, gdy odpowiedź zaginęła po udanym zapisie?

- W [Step Functions](../infra/modules/workflow/states.tf) rozdziel błędy przejściowe, błędy danych i konflikty. Przypisz odpowiedzialność za ponowienie do jednej warstwy dla danej klasy błędu. Ogranicz liczbę prób i dodaj losowy rozrzut opóźnień.
- Zacznij od jednego etapu Batch. Wykorzystaj zatwierdzony wynik tylko po sprawdzeniu wejścia, wersji reguł i manifestu. Po częściowym zapisie użyj nowego prefiksu próby. Przed ponowieniem SubmitJob uwzględnij możliwość, że pierwsze zadanie już działa.
- Zachowaj [warunkową aktywację S3](../internal/adapters/active.go). Po błędzie SQL posprzątaj tylko tymczasowe zasoby Glue należące do próby.

**Koszt i złożoność.** Minimalny koszt dodatkowych odczytów, średnia złożoność. Ponowienie całego zadania kosztuje więcej i może powielić pracę.

- [x] **Lokalnie** — [utrata odpowiedzi, przerwanie zapisu, pojedyncza aktywacja i brak ponowień błędów danych](aws-refactor.md#odzyskiwanie-wykonania).
- [ ] **AWS dev** — przerwij zadanie i sprawdź wznowienie. Po błędzie Athena potwierdź usunięcie bazy tymczasowej.

## II. Automatyzacja i kontrola obciążenia

### 3. Automatyczny start i zamrożenie wejścia

**Pytanie.** Jak często warto odświeżać analizę, gdy Firehose dostarcza wiele małych obiektów?

- Dodaj opcjonalny EventBridge Scheduler uruchamiający istniejący workflow. Domyślnie pozostaw go wyłączonego. Zachowaj ręczny start dla korekt historycznych.
- Rozszerz Prepare przed [planowaniem wydania](../internal/jobs/workflow.go). Zapisz niezmienny manifest dostępnych obiektów Raw dla okna i czasu odcięcia. Przy braku zmian pomiń Batch i Athenę.
- Rozróżnij ponowne dostarczenie tego samego wyzwolenia od świadomej korekty z nowym wejściem. Porównaj dwa interwały harmonogramu.

**Koszt i złożoność.** Minimalny koszt sterowania, średnia złożoność. Krótszy interwał może znacząco zwiększyć liczbę płatnych analiz.

- [x] **Lokalnie** — [puste okno, duplikat, późna dostawa i porównanie 15 oraz 60 minut](aws-refactor.md#automatyczny-start-i-zamrożenie-wejścia).
- [ ] **AWS dev** — uruchom [test MQTT](dev.md#wariant-z-mqtt) od publikacji do wyniku godzinowego Atheny. Osobno potwierdź wywołanie przez Scheduler, pominięcie niezmienionego wejścia i sprzątanie.

### 4. Skalowanie AWS Batch na Fargate i dwie strefy dostępności

**Pytanie.** Co poprawia druga podsieć, a co dodatkowe vCPU?

- W [module compute](../infra/modules/compute/main.tf) sparametryzuj listę podsieci i limit vCPU środowiska. Zachowaj domyślny limit 1 vCPU w dev, żeby ograniczyć koszty. Sprawdź wspólny VPC, strefy, dostępne adresy i trasę do wymaganych usług.
- Porównaj kolejno 1 AZ / 1 vCPU, 2 AZ / 1 vCPU i 2 AZ / 4 vCPU przy tej samej kolejce niezależnych zadań. Zmierz liczbę równocześnie pracujących workerów i czas opróżnienia kolejki. Osobno zmierz kolejkę, start kontenera i czas pracy.
- Sprawdź start nowego zadania w drugiej strefie. Przerwany kontener wymaga odzyskania z kroku 2.

**Koszt i złożoność.** Niski koszt krótkiego testu, niska złożoność przy dostępnych podsieciach. Większy limit pozwala równolegle obsłużyć więcej zadań. Pojedynczy worker nadal żąda 1 vCPU.

- [ ] **Lokalnie** — testami planu potwierdź wariant domyślny oraz odrzucenie błędnego VPC i dwóch podsieci tej samej AZ w wariancie Multi-AZ.
- [ ] **AWS dev** — potwierdź uruchomienie w każdej podsieci i porównaj przepustowość bez zakłócania współdzielonej sieci.

### 5. Kontrola współbieżności i ochrona przed przeciążeniem

**Pytanie.** Gdzie pojawia się wąskie gardło, gdy Batch uruchamia więcej workerów?

- Przy limitach 1 i 4 vCPU z kroku 4 uruchom nakładające się wydania. Sprawdź, czy [warunkowa aktywacja](../internal/adapters/active.go) chroni nowsze wydanie, gdy starsze kończy się później. Zmierz koszt pracy zakończonej konfliktem publikacji.
- Ogranicz liczbę równoległych operacji S3 w workerze. Zachowaj deterministyczny wynik, ograniczenie pamięci i anulowanie pracy po błędzie.
- Porównaj [limity API](../infra/modules/api/main.tf) dla lekkich i ciężkich tras. Dla 429 i przejściowych 503 ogranicz liczbę prób klienta. Zmierz, ile dodatkowych żądań powodują ponowienia.

**Scalanie okien odłóż.** Rozważ je dopiero, gdy przy docelowej przepustowości zaległości regularnie powodują przekroczenie celu świeżości z kroku 1 lub koszt powtarzanych analiz przekracza budżet. Scalaj wtedy wyłącznie automatyczne odświeżenia, zachowując wszystkie obiekty wejściowe. Ręczne korekty obsługuj osobno.

**Koszt i złożoność.** Średnia złożoność. Mniejsza współbieżność chroni zależności kosztem dłuższego oczekiwania.

- [ ] **Lokalnie** — spowolnij adapter S3. Sprawdź limit aktywnych operacji, kompletność danych i zgodność z przebiegiem sekwencyjnym.
- [ ] **AWS dev** — porównaj czas oczekiwania w kolejce, wiek aktywnego wydania, liczbę konfliktów i koszt analiz dla obu limitów. Przy krótkim skoku ruchu API porównaj p95, 429 i 5xx.

## III. Odporność i spójność

### 6. Kwarantanna danych i kontrolowane ponowne przetwarzanie

**Pytanie.** Kiedy można odrzucić jeden rekord, a kiedy trzeba zatrzymać całe wydanie?

- Rozdziel błędy dostawy IoT, odrzucenia walidacji i konflikty. Zachowaj zasadę, że konflikt pod jednym kluczem lub naruszenie integralności blokuje publikację.
- Użyj chronionego prefiksu S3, kodu przyczyny i odwołania do źródła. Ustal retencję oraz bilans przyjętych, odrzuconych i powtórzonych rekordów.
- Przetwórz poprawioną partię jako nowe wejście przez ten sam Clean. Zachowaj oryginalny manifest i powiązanie z korektą.

**Koszt i złożoność.** Minimalny koszt S3, średnia złożoność. Częściowa akceptacja pozwala kontynuować analizę, ale wymaga jawnego raportowania pokrycia.

- [x] **Lokalnie** — [bilans, kwarantanna, konflikt i dwukrotny replay korekty](pipeline.md#kwarantanna-i-korekta).
- [ ] **AWS dev** — odtwórz kontrolowany błąd dostawy z prefiksu błędów i uzgodnij bilans z Clean.

### 7. Dostępność API przy awarii i spójność pamięci podręcznej

**Pytanie.** Jak długo dashboard może bezpiecznie pokazywać starsze dane?

- W [API Lambda](../cmd/lambda/api.go) porównaj odczyt wskaźnika przy każdym żądaniu z krótkim TTL. Dla dopuszczonych agregatów sprawdź zwracanie starszego wyniku po przejściowym błędzie S3. Zacznij od 30 s TTL i maksymalnego wieku cache 5 min jako hipotezy.
- Izoluj wersje i zakresy uprawnień. Zachowaj autoryzację każdego żądania. Wyłącz fallback dla danych szczegółowych, błędów uprawnień i nieważnego manifestu. Bez bezpiecznej kopii zwróć błąd.
- Przekaż dashboardowi identyfikator wydania i informację o nieaktualności. Po zmianie wersji podczas pobierania widoku odrzuć mieszany wynik i ponów pobranie z limitem prób.

**Koszt i złożoność.** Minimalny koszt, średnia złożoność. Lokalny cache ogranicza odczyty S3, ale każda instancja Lambda ma własną kopię.

- [x] **Lokalnie** — [granice TTL i fallbacku, zmiana roli oraz przełączenie wydania](aws-refactor.md#spójność-odczytów-api).
- [ ] **AWS dev** — porównaj zimne i ciepłe wywołania, liczbę odczytów S3 oraz odsetek odpowiedzi ze starszej wersji.

### 8. Kontrolowane awarie całego przepływu

**Pytanie.** Czy mechanizmy z poprzednich kroków działają razem?

Testuj pojedyncze awarie już podczas implementacji. W tym kroku połącz je w powtarzalny scenariusz od Raw do dashboardu.

| Eksperyment | Oczekiwany efekt |
|---|---|
| Przerwanie Export po części zapisów | Poprzednie wydanie pozostaje aktywne |
| Dwie aktywacje z tym samym poprzednikiem | Tylko jedna zmiana wskaźnika wygrywa |
| Timeout Athena | Alarm, brak publikacji i sprzątanie zasobów próby |
| Błąd S3 podczas odczytu API | Dozwolony starszy wynik lub kontrolowany błąd |
| Duplikat wyzwolenia podczas przeciążenia | Ograniczona liczba prób i brak podwójnego efektu |

**Koszt i złożoność.** Niski koszt, średnia złożoność. Atrapami łatwo powtórzyć błąd w dokładnie wybranym momencie. Zachowanie integracji usług potwierdź w izolowanym dev.

- [ ] **Lokalnie** — dla każdego przypadku zapisz warunek początkowy, oczekiwany wynik i asercję stanu po odzyskaniu.
- [ ] **AWS dev** — dla wybranych awarii zmierz czas wykrycia, czas odzyskania i liczbę utraconych lub zdublowanych rekordów. Sprawdź sprzątanie po błędzie.

## IV. Wydajność i koszt

### 9. Profilowanie i koszt miliona rekordów

**Pytanie.** Co ogranicza przepustowość i która zmiana daje największy efekt za wydaną kwotę?

- Zacznij od 7 dni i 100 syntetycznych urządzeń. Zmieniaj jeden parametr naraz. Porównaj 1, 4 i 8 równoległych operacji S3, następnie CPU i pamięć zadania. Osobno sprawdź urządzenia skupione w jednej lokalizacji.
- Zmierz rekordy/s, szczyt pamięci, zajętość dysku, liczbę par kandydatów, czas kolejki, operacje S3 i bajty skanowane przez Athenę. Powtórz pomiar, by ocenić rozrzut.
- Oblicz koszt miliona rekordów jako `koszt przebiegu × 1 000 000 / liczba rekordów Raw`. Wymień uwzględnione usługi. Oddziel szacunki od pomiarów i wyniki lokalne od AWS.

**Koszt i złożoność.** Średnia złożoność. Najpierw zawęź warianty lokalnie. Większe okna i floty uruchamiaj dopiero po oszacowaniu kosztu małej próby.

- [ ] **Lokalnie** — wskaż wąskie gardło i potwierdź zgodność wyników przed optymalizacją i po niej.
- [ ] **AWS dev** — porównaj wariant bazowy z jednym wybranym wariantem. Uzasadnij wybór czasem i kosztem. Zachowaj pełne przeliczenie jako punkt odniesienia dla kroku 10.

### 10. Przetwarzanie przyrostowe i spóźnione pomiary

**Pytanie.** Które wyniki trzeba odtworzyć po otrzymaniu pomiaru z wcześniejszego dnia?

- Zacznij od [godzinowych grup populacji](architecture.md#widok-godzinowy-populacji). Zapisuj zależności od partycji Clean, skrótu wejścia i wersji reguł. Zachowaj wspólny kod obliczeń dla pełnego i przyrostowego przebiegu.
- Rozdziel czas pomiaru, czas dostępności i granicę zamknięcia okna. Po spóźnionej dostawie przelicz zmienioną partycję oraz zależne prognozy w ich oknie historycznym. Opublikuj korektę jako nowe wydanie.
- Dla dni D1–D7 dodaj w D8 pomiar z D5. Porównaj wyniki z pełnym przeliczeniem tego samego wejścia. Sprawdź, że wcześniejsze wydanie nadal odzwierciedla wiedzę z jego czasu odcięcia.

**Koszt i złożoność.** Najwyższa złożoność w planie. Mniejszy skan i krótsze wykonanie trzeba zestawić z kosztem utrzymania stanu i wykrywania zależności.

- [ ] **Lokalnie** — potwierdź zgodność z pełnym wynikiem dla korekty, duplikatu, zmiany reguł i zmiany czasu lokalnego.
- [ ] **AWS dev** — porównaj czas, skan i koszt z krokiem 9. Zdecyduj na podstawie pomiarów, czy rozszerzać mechanizm na kolejne analizy.

## Wspólne zasady odbioru

- Używaj danych syntetycznych. Zmiany kontraktów uzupełnij o przykłady, test producenta i konsumenta oraz strategię zgodności wersji.
- Stosuj [zasady Go i SQL](engineering.md) i [testy lokalne](testing.md). Plany Terraform sprawdzaj z atrapami dostawców bez apply.
- Testy AWS uruchamiaj wyłącznie w [izolowanym dev](dev.md) z ustalonym budżetem. Wyłącz harmonogram po eksperymencie. Zachowaj raport poza stosem, usuń zasoby i [sprawdź pozostałości](terraform.md#usuwanie-dev), także po awarii.
