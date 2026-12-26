# AWS · architektura przetwarzania wsadowego

[Projekt](../README.md) · [Kontrakt](data.md) · [Przykłady](pipeline.md)

## Środowisko AWS

Na tym etapie istnieje tylko konfiguracja `dev`. Każdy wdrażany moduł musi przejść [test pełnego usunięcia](terraform.md#usuwanie-dev). [Roadmapa](roadmap.md) określa, kiedy wdrażamy kolejne usługi.

## Architektura wykonania

[Stan implementacji, pomiary, koszty i dostęp](aws-refactor.md). W dev moduł ingestion dołącza się dla podanych certyfikatów. Opcja application dołącza Step Functions, Lambda, HTTP API, Cognito i prywatną stronę w S3 za CloudFront. Użytkownik korzysta z jednej domeny. Nowe integracje przeszły walidację lokalną. Odbiór AWS jest otwarty.

**Go + Terraform.** Jeden obraz workera obsługuje etapy clean, features i export. Na laptopie korzysta z plików, w [AWS Batch na Fargate](https://docs.aws.amazon.com/batch/latest/userguide/fargate.html) z S3. Wspólny kod wykonuje walidację i obliczenia sekwencyjne. SQL wykorzystuje katalog Glue oraz Athenę. [Granice kodu](engineering.md), [testy](testing.md) i [moduły Terraform](terraform.md) stanowią część specyfikacji MVP.

Dobór Batch pozwala wdrożyć program Go bez utrzymywania równoległej wersji reguł w Sparku. Wymaga obrazu ECR, konfiguracji sieci, ról i limitów zadania. Weryfikujemy ten wybór pomiarem na tygodniu danych. W pierwszej wersji kontrola i zapis Clean są fazami jednego zadania, bez dodatkowego uruchomienia kontenera między nimi.

W [opcjonalnym teście z AWS Emulator](testing.md#aws-emulator) lokalny worker odczytuje Raw i zapisuje Clean przez ten sam adapter S3 co w AWS Batch. Emulator działa wyłącznie w środowisku testowym. Diagram wdrożenia i przepływ produkcyjny pozostają bez zmian.

## Dwie drogi do tego samego jeziora

| Zakres | Początek | Koniec | Co sprawdzamy |
|---|---|---|---|
| Demo i test E2E analityki | Zestaw testowy w S3 Raw | Wydanie profili, prognoz, agregatów i metryk | Integrację usług AWS z prawdziwymi plikami, bez konieczności uruchamiania telefonów |
| Test integracji wejścia | Publikacja MQTT testowego telefonu | S3 Raw | Uprawnienia, treść, separatory, duplikaty i dostawę |
| Pełny test E2E | MQTT → AWS IoT Core → Firehose | To samo wydanie analityczne | Zgodność rezultatów dla identycznych pomiarów po deduplikacji |

W pierwszym teście podstawiamy zawartość jeziora. Nie podstawiamy wyników obliczeń. Wejście do analizy zaczyna się przed Clean, więc test obejmuje też schemat Raw, walidację, partycjonowanie i zapis Parquet.

## Docelowa dostawa

- Każde urządzenie ma własną tożsamość w IoT Core. Dla MVP integracji używamy tożsamości testowych. Temat MQTT to `phones/{phone_id}/positions`. Uprawnienia ograniczamy do własnego tematu. Identyfikator w treści ma być zgodny z tematem.
- [Reguła AWS IoT Core dla Firehose](https://docs.aws.amazon.com/iot/latest/developerguide/kinesis-firehose-rule-action.html) przekazuje jeden obiekt JSON na publikację. Ustawiamy separator LF w akcji reguły i wyłączamy tryb tablicowy. Nie dodajemy kolejnego separatora w Firehose. Osobna ścieżka błędów reguły oraz alarmy dostawy.
- Firehose buforuje NDJSON bez transformacji Lambda, konwersji formatu i dynamicznego partycjonowania. [Ustawienia początkowe bufora](https://docs.aws.amazon.com/firehose/latest/APIReference/API_BufferingHints.html) to 64 MiB lub 300 s. Nie zakładamy stałego czasu zapisu ani rozmiaru obiektu.
- [Prefiks czasowy Firehose](https://docs.aws.amazon.com/firehose/latest/dev/s3-prefixes.html) odpowiada przybliżonemu czasowi przyjęcia najstarszego rekordu obiektu przez usługę. Clean zawsze używa measured_ms. IoT Core obsługuje dostawę. Cała analiza pozostaje wsadowa.

## Jedno wykonanie Step Functions Standard na wydanie

| Krok | Usługa | Wynik |
|---|---|---|
| 1. Zamrożenie wejścia | Prepare w Lambdzie i S3 lub gotowy manifest testu | Lista niezmiennych obiektów Raw, run_id, zakres czasu i wersja schematu |
| 2. Kontrola | Go · AWS Batch | Raport błędów, konfliktów i liczności |
| 3. Clean | Go · AWS Batch | Parquet ZSTD, event_date według pomiaru UTC, rejestracja partycji w Glue |
| 4. Rekonstrukcja | Go · AWS Batch | Uporządkowane ślady, miejsca, przejazdy i epizody par |
| 5. Agregacja | Athena | Raporty minutowe, cechy dobowe, profile, ruch w komórkach i przejścia między miejscami |
| 6. Prognozy | Athena | Ranking celów, rozkłady populacji i porównanie z modelem bazowym |
| 7. Publikacja | Go · Batch, Lambda i S3 | Batch zapisuje i sprawdza wycinki, manifest i indeksy. Lambda przełącza wskaźnik z warunkiem ETag. |
| 8. Ewaluacja | Osobna rola oceny | Jakość na kolejnych dniach, opcjonalnie porównanie z etykietami syntetycznymi |

[Integracja z Atheną](https://docs.aws.amazon.com/step-functions/latest/dg/connect-athena.html) i [integracja z AWS Batch](https://docs.aws.amazon.com/step-functions/latest/dg/connect-batch.html) pozwalają czekać na zakończenie zadań. Przekazywać identyfikatory i ścieżki. Ciężkie dane zostają w S3. Ręczny start obsługuje gotowe zadania i korekty MQTT. [Opcjonalny EventBridge Scheduler](aws-refactor.md#automatyczny-start-i-zamrożenie-wejścia) uruchamia Prepare, który pomija dalsze etapy dla duplikatu, pustego okna lub już aktywnego wejścia.

## Wersje i kompletność

- run_id identyfikuje zbiór obserwacji. release_id wiąże go z listą obiektów, parametrami i wersją analizy. attempt_id izoluje kolejne próby. Każda próba pisze do pustego prefiksu. Po walidacji publikujemy manifest i dopiero potem zmieniamy wskaźnik aktywnego wydania.
- W teście znamy oczekiwaną liczbę rekordów. W docelowym strumieniu nie zakładamy istnienia manifestu wszystkich wysłanych przez telefon pozycji. Zamykamy listę dostępnych obiektów, raportujemy pokrycie i odświeżamy wynik w nowym wydaniu przy kolejnej dostawie.
- Dla dnia D profil obejmuje pomiary sprzed końca D dostępne do 02:00 dnia następnego. Jeśli godzina 02:00 nie występuje, granicą jest pierwsza dostępna chwila po zmianie czasu. Przy spóźnieniu odtwarzamy zależne dni od stanu poprzedzającego pierwszy zmieniony dzień. Korektę zachowujemy w oddzielnym release_id. Test historyczny korzysta z wersji dostępnej w chwili decyzji.
- Osobne prefiksy lub buckety dla testu i wejścia MQTT. Osobne role do zapisu, obliczeń, publikacji i oceny. Prywatne S3, szyfrowanie, ograniczony dostęp do dokładnych śladów. Opcjonalny zbiór truth jest poza uprawnieniami analityki. Dashboard korzysta z opublikowanych wycinków.

## Pomiar kosztu i poprawności

Zaczynamy od 7 dni dla pełnej populacji. Rejestrujemy skanowane bajty Athena, czas vCPU i zajętość pamięci zadań Batch, wykorzystanie dysku tymczasowego, liczbę i rozmiar obiektów, czas wykonania i liczbę porównań par. W teście wejścia osobno mierzymy wolumen MQTT i Firehose. [CTAS i INSERT INTO](https://docs.aws.amazon.com/athena/latest/ug/ctas-insert-into.html) dzielimy na zapisy do 100 partycji. 84 dni lokalne w Nowym Jorku przecinają 85 dat UTC. Przed serią eksperymentów ustalamy limit skanowania i budżet.

## Widok godzinowy populacji

[Publikacja](publication.md#dashboard-i-rest-api) materializuje rozłączne grupy telefonu w godzinie. Dla symulacji wykorzystuje istniejący odczyt Clean. Ścieżka agregatowa pomija profile, pary i eksport GPS. Czyta tylko partycje UTC przecinające okno treningowe i dobę raportu. Wspólny czytnik sprawdza skrót, schemat i bilans Parquet. Agregator przechowuje skrajne próbki na urządzenie i godzinę jednej partycji, następnie zachowuje tylko grupy. Ponieważ granice godzin UTC nie przecinają partycji, można materializować je niezależnie.

Wyjątek dla przypiętej symulacji obejmuje współrzędne w decymetrach z całego wydania. Lokalne API indeksuje je przy starcie. Lambda odczytuje indeks przygotowany przez Batch, udostępnia godzinami i utrzymuje w pamięci. Ścieżka v2 nie tworzy historii indywidualnej.

API liczy statystyki na skompaktowanych grupach, bez skanowania GPS. Obecna implementacja przelicza okno przy publikacji i przechowuje wynik JSON w pamięci. Przy większej skali kolejnym etapem jest utrwalenie grup w Parquet ZSTD według daty UTC i wersji reguł, ponowne użycie partycji po skrócie Clean oraz odczyt przez Glue i Athenę. Zmiana partycji wymaga odtworzenia zależnych prognoz do 28 dni. Przed wdrożeniem mierzymy czas do publikacji, pamięć, bajty odczytane i p95 odpowiedzi dla filtrowanej doby.

## Tygodniowe grupy osób

Wspólny SELECT [coverage](../analytics/sql/coverage.sql) wystawia 60-bitową maskę minut na telefon i godzinę UTC dla `pair_day` oraz publikacji. [Publisher](../internal/release/publish.go) w zaufanej symulacji z rejestrem używa tych masek i odczytanych epizodów, aby [wyliczyć skład grup](../internal/discovery/discovery.go) przed utworzeniem manifestu. Wynik należy do wydania. Nie wymaga osobnego stanu Step Functions ani bazy zapisu użytkowników. API indeksuje wynik tylko w trybie szczegółowym. Szczegóły opisuje [kontrakt publikacji](publication.md#automatyczne-grupy-współobecności).
