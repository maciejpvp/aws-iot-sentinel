# Testowanie lokalne i na AWS

[Zasady implementacji](engineering.md) · [Terraform](terraform.md) · [Eksperyment](demo.md)

## Powtarzalny start z czystego repozytorium

Wykonaj `make bootstrap`, następnie `make test` i `make test-infra`. [Workflow PR](../.github/workflows/pr.yml) wykonuje te same polecenia i sprawdza wyścigi. Wersje narzędzi znajdziesz w [go.mod](../go.mod) i [.terraform-version](../.terraform-version).

| Dostępny cel | Wymagania | Sprawdzany wynik |
|---|---|---|
| `make bootstrap` | Go, Terraform i dostęp do rejestrów | Kontrola wersji, pobranie zależności, init bez backendu z blokadą tylko do odczytu |
| `make test` | Go, bez Dockera i konta AWS | gofmt, go mod tidy -diff, go vet, testy Go i kontrakty v1 na małych danych |
| `make test-race` | Go z obsługą race, cgo i kompilator C | Testy Go z wykrywaniem wyścigów |
| `make test-infra` | Terraform po bootstrap | Formatowanie, walidacja i testy planu na atrapach |
| `make replay` | Go i opis wejścia testowego | Uruchomienie Clean, raport i pliki w osobnym katalogu tymczasowym |
| `make test-emulator` | Go, Docker, curl i dostęp do rejestru przy budowie obrazu | Opcjonalna integracja adaptera S3 przez AWS SDK for Go v2 |
| `bash tests/aws/guards.sh` | Bash i jq, bez konta AWS | Kontrola planów, sesji tymczasowej, potwierdzenia celu, odtwarzania stanu, sieci, budżetu, limitu oczekiwania i sprzątania po błędzie |
| `make test-aws-e2e` lub `make test-aws-e2e-mqtt` | [Wydzielony AWS dev i Chromium](dev.md#e2e-z-dashboardem) | Płatny przebieg od S3 po zalogowany dashboard z usuwaniem stosu. Wariant MQTT sprawdza także dostarczenie do S3 i wynik godzinowy Atheny |
| `make test-aws` | [Zatwierdzony cel dev](dev.md), AWS CLI v2, Docker, Bash, jq, Go i Terraform | Płatny cykl z porównaniem Clean i Atheny oraz usuwaniem zasobów |
| `make cleanup-aws` | Ten sam cel, AWS CLI v2, Bash, jq i Terraform | Ponowienie usuwania i kontrola przez API |
| `make test-local` | Go, Docker z Linux, Bash, jq, curl, shasum | Od syntetycznego Raw przez Parquet i Trino do lokalnego wydania bez AWS |
| `make test-dashboard` | Node.js 22.13+, npm, dostęp do rejestru przy pierwszej instalacji | Testy TypeScript, kontrola typów i produkcyjna kompilacja Vite bez danych i Dockera |
| `make dashboard` | Go, narzędzia `make test-dashboard` oraz aktywne wydanie lub wymagania `make test-local` | Vite i API na localhost, wymagane Bash i curl |

Przypinamy toolchain Go, wersję CLI Terraform, zależności go.sum, wersje dostawców i digest obrazu Trino. Do obrazu workera dołączamy bazę stref czasowych potrzebną America/New_York. Czas systemowy testów jest stały lub wstrzyknięty. Próbki mają ziarno, oczekiwane wyniki i wersję schematu. Po pobraniu zależności zwykłe testy muszą przechodzić bez sieci zewnętrznej, konta AWS, ustawionego profilu i dostępu do metadanych instancji. Trino działa na sieci lokalnej testu.

## Artefakty dev bez AWS

Po bootstrap wykonaj `make lambda` (wymaga zip), `make test-dashboard`, `make test-infra` i `terraform -chdir=infra/envs/dev test -test-directory=full-tests`. Ostatni plan łączy wszystkie moduły z lokalnym ZIP i katalogiem dist. Testy modułów używają małego pliku zastępczego. Oba zestawy pracują na mock_provider z command = plan. Testy Go sprawdzają też rejestrację tras, JWT przekazany przez bramę, izolację cache, gzip, błędne części UNLOAD i konkurencyjne przełączenie wskaźnika. Test historii 90 dni sprawdza ponowny odczyt indeksu i wielkość skompresowanych odpowiedzi.

Po odrębnej autoryzacji dev sprawdź logowanie PKCE, odrzucenie niewłaściwego issuer, audience, tokenu ID, grupy i scope, odmowę dostępu do S3 bez OAC, przejście SPA po odświeżeniu i brak współdzielenia odpowiedzi API między kontami. Zmierz zimne starty i wymuś równoległą publikację oraz błąd przed aktywacją. Sprawdź każdy alarm i pełny cykl usuwania.

## Zintegrowane wydanie lokalne

`make test-local` wymaga działającego Dockera z około 4 GiB pamięci na maszynę wirtualną i miejsca na obraz Trino oraz katalog roboczy. [Skrypt](../tests/local/run.sh) tworzy prywatny katalog próby, uruchamia kolejno generator próbek, Clean, features, Trino oraz eksport. Korzysta z obrazu Trino 477 przypiętego po digest, katalogu Hive na lokalnym systemie plików kontenera i losowego portu 127.0.0.1. Kopiuje pliki przez Docker CLI bez montowania katalogów użytkownika. Nie używa AWS ani emulatora.

Zapytania z `analytics/sql` działają w jednej odizolowanej bazie testu. Lokalny Trino liczy tabelę minut partiami po maksymalnie cztery partycje UTC, aby ograniczyć pamięć rankingu bez dzielenia minut. Na końcu test prognoz wykonuje ponownie ten sam SELECT bez ostatniego dnia i porównuje wcześniejsze wyniki w obie strony. Test populacji wykonuje wspólny SELECT na czterech wcześniejszych tygodniach (2, 4, 8, 10 urządzeniominut). Oczekuje mediany 6, wartości bazowej 10 i pominięcia nowego pola znanego dopiero po odcięciu. Po zakończeniu kontener i katalog próby są usuwane. Zweryfikowane wycinki pozostają w `out/releases/`. Wskaźnik `out/active` zmienia się atomowo dopiero po weryfikacji. Nie usuwaj katalogu aktywnego wydania. Po wymuszonym przerwaniu procesu sprawdź, czy przebieg już nie działa, zanim usuniesz ewentualną pustą blokadę `out/.replay-lock`.

### Sprawdzenie dashboardu

`make test` sprawdza m.in. odpowiedzi REST API, w tym 503 i ponowienie. `make test-dashboard` sprawdza m.in. trasy dashboardu, półotwarte okno dowodu oraz odrzucanie niepoprawnego pliku ewaluatora. W CI ten krok działa osobno na Node.js 24. Po `make dashboard` otwórz http://127.0.0.1:5173. Sprawdź widok na dużym ekranie i przy szerokościach 390 oraz 320 px. Otwórz bezpośrednio `/overview/weekly?region=Chelsea`, przejdź do `/groups/devices/compare` i odśwież kartę. Otwórz w nowej karcie skopiowane adresy przejazdu, dowodu i historii postoju. Porównaj aktywne zakładki, filtry, stronę i miarę. W dev na AWS sprawdź też powrót do właściwego widoku po logowaniu.

1. Porównaj liczniki z rankingiem rejonów i skupisk. Sprawdź podgląd Chelsea z mapy i klawiaturą z rankingu. Pozostałe wartości mają pozostać widoczne bez zapytania do API. Sprawdź Escape po otwarciu pomocy i po zaznaczeniu. Przeciągnij mapę i kliknij tło. Powiększenie ma zachować warstwę, kamerę i zaznaczenie. Zmień godzinę i sprawdź wygaśnięcie zaznaczenia skupiska.
   - Na mapie rejonów symulacji najedź na Central Park, otwórz menu prawym przyciskiem, zamknij je przez Escape. Bez żądania śladów. Przybliż kółkiem nad rejonem, a potem powtórz dwuklikiem. Sprawdź liczbę fioletowych punktów i telefonów na liście względem licznika. W szczegółach rejonu pobierana jest tylko godzina analizy. Wybierz wiersz, kliknij punkt i wróć z profilu. Zmień chwilę w godzinie, potem godzinę. Sprawdź ten sam gest z aktywnym wiekiem i poza symulacją, bez danych indywidualnych.
   - Zastosuj filtr Chelsea, zmień na Midtown i sprawdź Wstecz oraz Dalej. Usuń rejon bez utraty wieku. Na mapie wieku sprawdź osoby w całym okresie i brak dostępu do GPS. Po usunięciu wieku wracają telefony. Porównaj reset z wyczyszczeniem filtrów.
   - Sprawdź ostatnią intencję przy opóźnieniu odpowiedzi i ponowienie po 503. Dla filtrów ruchu bez wspólnych obserwacji sprawdź zero i pusty wykaz. W trybie agregatowym sprawdź warstwę pól i brak funkcji indywidualnych.
   - Obejrzyj osiem widoków symulacji w obu motywach przy 1440 × 900, 1280 × 720, 1024 × 768 oraz na telefonie. Sprawdź dotyk, powiększenie, fokus i sterowanie pomocą. Nie zapisuj odpowiedzi GPS w dzienniku testu.
2. W kalendarzu ustaw zakres 07:00–10:00 dla jednej daty i kliknij Zastosuj. Sprawdź trzy godziny oceny, odtwarzanie po zwinięciu wykresu i zmianę rozmiaru obu paneli klawiaturą i myszą.
3. Skrótem ⌘K lub Ctrl+K znajdź `p017`. Wybierz przejazd GPS, zmień próbkę i wróć do populacji. Sprawdź jasny motyw i porównanie z plikiem ewaluatora dla właściwego wydania.
   - Sprawdź, czy etykieta identyfikatora telefonu i przycisk × w filtrze są wyrównane w poziomie również na telefonie. W profilu sprawdź zakładki, zmianę telefonu, histogram wyjazdów i przyjazdów oraz zakładki inspektora.
   - Wybierz powtarzalny kierunek, porównaj liczbę przejazdów z `events.recurring` i zmień miarę z czasu na dystans. Na drugiej stronie tabeli otwórz pojedynczy przejazd, wróć przez Wstecz i sprawdź stronę oraz miarę. Wybierz nakładanie jednego kierunku, przełącz na pojedynczą trasę i sprawdź brak pozostałych śladów. Zawęź okres do dnia bez powtórzeń. Nie może pojawić się pełna historia zamiast brakującej trasy.
   - Sprawdź obsługę list wyboru klawiaturą i myszą, wyszukiwanie telefonu, Escape wewnątrz kalendarza, niedostępne miary w grupach i wybór trasy na mapie. Na wykresie **Pory dnia** sprawdź godzinę bez zdarzeń, przełączanie wyjazdów i przyjazdów oraz przypięcie odczytu.
   - W **Miejscach** porównaj ostatni postój i najnowszy wpis historii. Porównaj dzienne i tygodniowe sumy przed zaokrągleniem z `dwell_s`. Sprawdź postój przez północ, krótszy zakres i zmianę miejsca. Testy `stays.test.ts` obejmują zmianę tygodnia, obie zmiany czasu i przerwy w godzinie. `TestHistoryRange` w Go sprawdza wizyty na granicach, bez miejsca i bez końca.
4. Sprawdź pobranie GPS bieżącej i kolejnej godziny dopiero po włączeniu warstwy GPS lub otwarciu mapy bądź inspektora telefonu. W inspektorze wybierz Trasy, otwórz dowód i wróć do poprzedniego przejazdu. Dla Jonesa wybierz 2 lutego 2026, potem pierwszy tydzień i pełne 30 dni. Sprawdź kolejno 2, 14 i 60 przejazdów, opcje Trasa i GPS, przełączenie osoba–telefon i cofnięcie zakresu. Przypnij grupę, wybierz przedział wieku, wróć do populacji, wybierz miejsce OSM i rejon. Testy Go obejmują brak dostępu do szczegółów poza symulacją, próg grupy, granicę godziny, prognozę bez wycieku celu i agregatowy eksport v2.

5. W trybie **Urządzenia** w kreatorze dodaj zagnieżdżone OR, sprawdź SQL i zapisz grupę. Odśwież stronę, zmień nazwę, skopiuj i usuń kopię. Otwórz statystyki grupy urządzeń i sprawdź mapę telefonogodzin. Wybierz **Porównaj**, ustaw A i B, zamień strony i sprawdź znak różnicy. Kliknij mapę cieplną i sprawdź wspólne luki, czas i skalę obu serii. Grupy wieku ani pojedyncze telefony nie mogą wejść do porównania. Odepnij grupę i wróć do przeglądu. Przełącz wykres na aktywność i strukturę ruchu. Zapisz widok, zmień filtry i odtwórz widok po odświeżeniu karty. Sprawdź też zmianę zakresu na dzień, tydzień i miesiąc. Testy TypeScript obejmują granice lokalnych dni, pominięcie ukrytych godzin i porównanie klas ruchu.

6. Na mapie włącz GPS i sprawdź dzień, tydzień i 30 dni. Najedź na wykres bez zmiany czasu mapy. Kliknij między pełnymi godzinami, potem podczas odtwarzania przeciągnij uchwyt poza obie krawędzie. Podgląd pokazuje sekundy i dane właściwej godziny. Podczas przeciągania nie powinny pojawiać się żądania GPS dla mijanych godzin. Po zwolnieniu sprawdź czas mapy i kontynuację odtwarzania do końca zakresu. Przy wstrzymanym odtwarzaniu sprawdź Home, End, strzałki (sekunda) i Shift ze strzałką (godzina).

## Siedem poziomów testów

| Poziom | Co uruchamiamy | Przykład awarii do wychwycenia |
|---|---|---|
| Jednostkowe | Funkcje Go i testy tabelaryczne bez I/O | Granica UTC, zmiana czasu, puste okno, odległość na granicy progu postoju |
| Komponentowe | Pojedynczy przypadek użycia, pliki tymczasowe, kontrolowana awaria czytnika lub zapisu | Anulowanie w połowie pliku, brak manifestu sukcesu po błędzie, niezmienny wynik po ponowieniu |
| Kontraktowe | Schematy oraz przykłady wejść i wyjść czytane przez prawdziwe dekodery | Sekundy zamiast ms, pole null, brak końcowego LF, inny typ logiczny Parquet, niezgodna wersja manifestu |
| Integracja lokalna | Ten sam worker Go, prawdziwy Parquet, Trino i wspólne SELECT | Niezgodne klucze między wizytami a dowodami, błędna partycja albo użycie przyszłych danych |
| AWS Emulator (opcjonalnie) | Produkcyjny adapter S3 z lokalnym endpointem SDK | Błędny klucz obiektu, obsługa braku obiektu, niepoprawny zapis lub odczyt Parquet |
| Infrastruktura | Terraform validate oraz terraform test z planem i atrapami | Niewłaściwa rola, prefiks, zależność między modułami lub dodatkowa transformacja Firehose |
| Integracja AWS | Wydzielony stos Terraform w środowisku dev i rzeczywiste usługi | Odrzucony zapis S3, różnica silnika SQL, utracony separator albo niedostępny obraz ECR |

## Lokalny przebieg Clean

| Polecenie | Wynik |
|---|---|
| `make replay` | b29a i późniejsze powtórzenie. Cztery wiersze Raw, trzy Clean, jeden duplikat. Jedna partycja UTC z 2 marca |
| `make replay JOB=control/r01/boundaries-job.json` | Sześć pomiarów, dwa telefony, dwie daty UTC, jeden pomiar LOW_ACCURACY. Luka 300 s i przejście z 01:59:45 do 03:00:00 w 15 s |
| `make replay JOB=control/r01/conflict-job.json` | Oczekiwany błąd CONFLICT i plik kwarantanny. Brak manifestu sukcesu |

Dla własnego katalogu użyj `go run ./cmd/worker -input testdata -job control/r01/duplicate-job.json -output out -shards 4`. Kolejna próba wymaga nowego `attempt_id`, a zmiana zatwierdzonego wydania nowego `release_id`. Bez `-output` każdy przebieg dostaje osobny katalog tymczasowy. Po obejrzeniu wyników możesz go usunąć.

[Testy integracyjne](../tests/integration) sprawdzają typy i kompresję zapisanych kolumn, SHA-256, kolejność obiektów, różną liczbę fragmentów, granice doby i najwcześniejszą dostępność. Obejmują też anulowanie, awarię przed zatwierdzeniem i ponowienie. Przy porównaniu projekcji na przykładzie b29a tolerujemy 1 µm w punkcie początkowym i do 2 cm dla zaokrąglonych odległości.

## Wizyty i miejsca

Uruchom bez AWS i Dockera

```sh
go test -count=1 ./internal/mobility
go test -count=1 -run '^TestVisitReplay$' -v ./tests/integration
```

[Scenariusz](../tests/integration/visits_test.go) generuje dwa telefony. Pierwszy pozostaje w miejscu od 21:00 do 07:00 w Nowym Jorku. Po pierwszej dobie wizyta jest otwarta. Po drugiej ma ten sam identyfikator, 36 000 s pobytu i potwierdzenie wyjścia o 07:05. Drugi telefon przekracza północ UTC, a czterominutowa luka przerywa obserwację. Test wprowadza również spóźniony pomiar, zmienia kolejność obiektów i liczbę fragmentów Clean, sprawdza odczyt tabel Parquet i odrzucenie uszkodzonej partycji.

Testy pakietu obejmują progi czasu, promienia, dokładności, granice odcięcia, zmianę czasu w obu kierunkach, powrót przed potwierdzeniem wyjścia i grupowanie miejsc po różnych dniach. Polecenie `make test` obejmuje oba zestawy.

## AWS Emulator

Uruchom `make test-emulator` albo ręcznie uruchom workflow `Pull request checks` przez `workflow_dispatch`. Zwykły PR pomija emulator. [Dockerfile](../tests/emulator/Dockerfile) przypina wersję [AWS Emulator v1.0.1296](https://github.com/aws/aws-emulator/releases/tag/v1.0.1296) i obraz bazowy. [Skrypt](../tests/emulator/run.sh) otwiera losowy port tylko na 127.0.0.1, sprawdza gotowość przez HTTPS i kopiuje certyfikat oraz poświadczenia bieżącego procesu do prywatnego katalogu tymczasowego. Po zakończeniu usuwa katalog i kontener z danymi. Obraz może pozostać w lokalnej pamięci podręcznej Dockera.

Profil `emulator` w Go wymaga tych plików i jawnego lokalnego endpointu. Nie pobiera domyślnego profilu AWS. Telemetria emulatora jest wyłączona. Sposób instalacji opisuje [instrukcja AWS dla Dockera](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html).

1. Uruchom odizolowaną instancję [AWS Emulator](https://github.com/aws/aws-emulator) w wersji przypiętej dla tego profilu. Sprawdź gotowość z limitem czasu. Użyj wyłącznie testowych poświadczeń i lokalnego endpointu S3. Błędna konfiguracja albo niedostępność emulatora kończy ten test błędem bez próby połączenia z AWS.
2. Utwórz tymczasowy bucket. Załaduj manifest i te same dane b29a z powtórzeniem co w teście plikowym. Wykonaj etap clean z produkcyjnym adapterem S3. Odczytaj przez SDK wynikowy Parquet i raport. Oczekuj czterech rekordów Raw, trzech w Clean i jednego duplikatu.
3. Uruchom wspólne asercje dla wariantu plikowego i S3. Sprawdź zgodność rekordów, kluczy partycji i liczników. Osobno sprawdź brak obiektu wejściowego i brak publikacji po błędzie. Po teście zatrzymaj instancję także w przypadku awarii.
4. Przed aktualizacją wersji lub rozszerzeniem zakresu sprawdź potrzebne operacje w [raportach zgodności wydań](https://github.com/aws/aws-emulator/releases) i porównaj mały przypadek ze środowiskiem dev. Rozbieżność emulatora opisz w teście. Nie dodawaj obejść w kodzie produkcyjnym.

[Ograniczenia AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/what-is-service.html) wykluczają traktowanie tego testu jako potwierdzenia polityk IAM lub wydajności. Testy SQL pozostają w Trino i Athenie, testy planów Terraform korzystają z atrap dostawców.

## Próbki i symulacja zdarzeń

W `testdata/` przechowujemy małe syntetyczne dane. Każdy przypadek ma wejście, oczekiwany status i sprawdzalne wartości. Do repozytorium nie trafia 84-dniowy eksport.

| Przykład | Granica i kontrakt | Oczekiwanie |
|---|---|---|
| mqtt-position | Temat oraz osobno bajty komunikatu z [pipeline](pipeline.md) | Pięć pól telemetrii bez technicznych identyfikatorów uruchomienia |
| firehose-object | Gotowy obiekt NDJSON po buforowaniu, kilka rekordów, jeden LF na rekord | Ten sam parser co dla S3. Brak sztucznej koperty zdarzenia Lambda |
| release-input | [Wejście Step Functions](publication.md), lista obiektów i ich skróty | Spójne run_id, release_id, attempt_id i odwołania do artefaktów |
| batch-job | Zapisane polecenie kontenera i deskryptor [zadania](processing.md) | Lokalny proces przyjmuje te same argumenty i odczytuje identyczny opis |
| service-errors | Zanonimizowane odpowiedzi SDK lub testowy serwer HTTP | Przejściowe ograniczenie, trwała odmowa, brak klucza i poprawne zakończenie kontekstu |

Nie tworzymy fikcyjnej integracji S3 → Lambda. Po wdrożeniu w środowisku dev porównujemy przykłady z rzeczywistymi, oczyszczonymi rezultatami reguły i uruchomień. Zmiana kontraktu aktualizuje producenta, konsumenta i próbki zgodności w tej samej zmianie.

## Jeden scenariusz regresji od Raw do publikacji

1. Mały zestaw zawiera dwie doby wokół północy, dwa telefony, wizytę, przejazd, współobecność, opóźniony obiekt i powtórzenie. Osobny dłuższy zestaw obejmuje wystarczająco dużo przejść do prognozy. Wariant konfliktowy ma zakończyć się przed publikacją.
2. Uruchom clean na plikach. Odczytaj rzeczywisty Parquet i sprawdź typy, event_date, raport oraz zachowanie najwcześniejszej dostępności. Wariant b29a z powtórzeniem ma cztery wiersze wejściowe i trzy wyjściowe.
3. Uruchom features na wyniku. Sprawdź pojedynczą wizytę przez północ, przerwę ponad 180 s oraz parę pochodzącą z dwóch fragmentów. Zmień kolejność plików i powtórz.
4. Wstaw rekordy odczytane z Parquet do lokalnych relacji testowych Trino. Uruchom właściwe SELECT i porównaj z ręcznie opisanymi oczekiwaniami. Zmiana przyszłego celu nie może zmienić wcześniejszej prognozy.
5. Przekaż wyniki SQL do publish. Zweryfikuj wszystkie odwołania manifestu i brak danych truth. Wstrzyknij błąd przed zatwierdzeniem i potwierdź zachowanie poprzedniego wydania.
6. Powtórz ten sam zestaw na AWS. Porównuj posortowane rekordy po kluczach, liczności, typy, null, wyniki rankingów i czasy. Dla liczb zmiennoprzecinkowych określ tolerancję w kontrakcie pola. Pomijaj losowe nazwy plików i metadane fizyczne Parquet. Różnice wymagają wyjaśnienia przed promocją.

## Jakich zachowań lokalny wynik nie potwierdza

| Wymagany test w AWS | Co potwierdzamy |
|---|---|
| IoT Core → Firehose → S3 | Uwierzytelnienie urządzeń, izolacja tematów, działanie reguły i ścieżki błędu, separator, buforowanie, rzeczywiste prefiksy oraz kompletność po dostawie |
| IAM, S3 i szyfrowanie | Efektywne uprawnienia ról, odrzucenie odczytu truth przez worker, odrzucenie zapisu poza prefiksem, warunkowa publikacja przy wyścigu dwóch prób |
| Glue Data Catalog i Athena | Rejestracja i wybór partycji, rozpoznanie typów Parquet, strefy czasowe, CTAS, wspólne SELECT oraz liczba skanowanych bajtów |
| AWS Batch na Fargate | Pobranie obrazu z ECR, dostęp z sieci do S3 i logów, rola zadania, kod wyjścia, przerwanie i zużycie pamięci oraz dysku |
| Step Functions Standard | Przepływ parametrów, oczekiwanie na zadania, Retry/Catch, timeout, bezpieczne ponowienie i brak przedwczesnej publikacji |
| Cały stos | Limity, opóźnienia, koszt, alarmy i sprzątanie po nieudanym uruchomieniu |

Wynik testu z AWS Emulator nie zwalnia z powyższych kontroli w środowisku dev.

## CI i wdrożenia dev

[Workflow AWS](../.github/workflows/dev.yml) uruchamia wyłącznie ręcznie wybrany [cykl dev](dev.md) albo sprzątanie. Dla b29a [weryfikator](../tests/aws/main.go) porównuje bilans i skróty, uporządkowane wiersze z Parquet i [SELECT](../tests/aws/positions.sql), łącznie z pustym `gap_s`. Identyfikatory, znaczniki czasu i flagi muszą być identyczne. Dla reprezentacji zmiennoprzecinkowej w Athenie oraz współrzędnych projekcji między platformami tolerancja bezwzględna wynosi 10⁻⁶ w jednostce kolumny. Skrypt sprawdza nazwy i typy kolumn według specyfikacji v1.

- **Każdy PR** przechodzi kontrolę formatowania, go vet, testy Go, kontrakty i testy Terraform bez poświadczeń AWS. Testy Go uruchamiamy także z wykrywaniem wyścigów na wspieranej platformie. Integrację lokalną dołączymy wraz z implementacją przepływu.
- **Przed wdrożeniem na dev** jawny workflow sprawdza konto i region dev względem dozwolonej listy, wdraża izolowany stos z zatwierdzonego planu i wykonuje mały zestaw AWS. Konto produkcyjne nie jest celem testów. Oddzielny test MQTT jest wymagany dla zmian wejścia i przed pierwszym pełnym wydaniem.
- **Po teście** eksportujemy raport poza stos i wykonujemy [procedurę usuwania dev](terraform.md#usuwanie-dev), także po awarii. Pozostałe zasoby lub niepełna weryfikacja oznaczają błąd zadania CI. Oznaczenia właściciela i czasu wygaśnięcia pozwalają wykryć pozostałości. Pełne przebiegi 7 i 84 dni uruchamiamy oddzielnie od testów PR.

## Historia populacji

W **Grupy → Populacja** otwórz statystyki 18–44 z katalogu i z przeglądu. Sprawdź mapę bez indywidualnych śladów, ranking, powiększenie, powrót i przejście z rejonu do postojów. Wybierz **Porównaj** z 45+, sprawdź domyślny zestaw oraz ograniczenie do Central Park, wyjazdów z domu i powtarzalnych przejazdów. Zamień grupy, odśwież adres i sprawdź ten sam rejon. Przy różnej liczebności porównaj częstości na 100 osób. Sprawdź luki w obu szeregach ruchu i obsługę małego dopełnienia. W raporcie OSM sprawdź parki i poranki, miary tygodniowe, porównanie pracy biurowej i zdalnej oraz brak możliwości połączenia wieku z narodowością. Przy porankach lub parkach dodaj warunek. Sprawdź blokadę raportu bez zmiany miary. Wybierz zgodną miarę i sprawdź podgląd SQL. Oś tygodniowa nie powinna pokazywać odtwarzania. Wybierz całe wydanie i kliknij tydzień. Zmień tryb na urządzenia i wróć do populacji. Testy `internal/population` obejmują stałe tygodnie z przejściem czasu, poranki, filtr bez dopełnienia, minimalną liczebność i ponowne zapytania. Testy dashboardu obejmują mianowniki i dobór porównywalnych grup. Test historii sprawdza także liczebności właścicieli, widoczne klasy obu raportów, statystyki grup wieku, obecność danych Central Park i brak identyfikatorów na mapie grupy.

Po [odtworzeniu 90 dni](population.md) polecenie `SENTINEL_HISTORY_TEST="out/$(cat out/active)" go test -count=1 -run TestSimulationHistory -v ./internal/dashboard` sprawdza realne wydanie z domyślnym ziarnem i 100 osobami. Obejmuje 2159 godzin z przejściem na czas letni, zgodność rozkładów i liczności, zajęcia właścicieli, wiele telefonów, grupę wieku, miejsca, przepływy, anomalie, ocenę tygodnia i profil z GPS. Zwykłe `make test` pomija duży eksport. Mała próba w `internal/simulator` sprawdza deterministyczność, wyłączność Raw, zmienioną zawartość rejestru, zmianę czasu, opóźnienie, kolejność i deduplikację w Clean.

## Automatyczne grupy osób

`make test` sprawdza między innymi wspólny wierzchołek i krawędź trójkątów, dwa telefony, odrzucenie tłumu, przerwę pokrycia, zmianę czasu, podział, połączenie, błędne referencje i brak dostępu w agregacie. `make test-dashboard` sprawdza przypięcie składu i ukrywanie małych różnic. `make test-local` pokrywa zgodność starszego scenariusza bez rejestru. Po [odtworzeniu historii](population.md) uruchom z katalogu repozytorium

```sh
SENTINEL_DISCOVERY_LAKE=out/lake go test -count=1 -run TestCoverageHistory -v ./internal/discovery
SENTINEL_HISTORY_TEST="out/$(cat out/active)" go test -count=1 -run TestSimulationHistory -v ./internal/dashboard
```

Pierwszy test porównuje pokrycie z Trino dla par z jednym telefonem na osobę i powtarza odkrywanie bez odrzucania tłumu. Drugi czyta wydanie, zapisuje i wczytuje cache oraz sprawdza API. Dla wydań z blokiem grup sprawdza także tagi, dowody, brak obcych telefonów i czas odpowiedzi.

W przeglądarce otwórz `/groups/discovered/list?week=2026-03-23`. Sprawdź profil, powrót z tagu, epizod na mapie, Wstecz, przejście przez wszystkie widoki po włączeniu filtra oraz odpięcie. Otwórz link w drugiej sesji. Zmień `release` w adresie i sprawdź komunikat. Dla domyślnego ziarna tydzień od 16 marca pozostaje pusty.
