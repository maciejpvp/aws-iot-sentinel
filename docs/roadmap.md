# Plan implementacji · aws-iot-sentinel

[Projekt](../README.md) · [Zasady kodu](engineering.md) · [Testy](testing.md) · [Usuwanie dev](terraform.md#usuwanie-dev) · [10 eksperymentów Cloud Architecta](cloud-architect.md)

Na razie budujemy tylko **dev**. Każda faza ma sprawdzalny wynik. Od pierwszego wdrożenia na AWS częścią odbioru jest cykl **deploy → test → destroy → kontrola pozostałości**. Wszystkie dane stosu dev są tymczasowe.

## 1. Fundamenty projektu · Project Foundation

- [x] Utworzyć moduł Go i strukturę repozytorium według [planu pakietów](engineering.md). Przypiąć wersje narzędzi i zależności.
- [x] Przygotować Makefile, kontrolę formatowania, testy Go, walidację kontraktów i CI dla PR bez poświadczeń AWS.
- [x] Zdefiniować kontrakty telemetrii, manifestu i tabel v1 oraz małe syntetyczne przykłady.
- [x] Założyć root Terraform w `infra/envs/dev`, walidację konta i regionu, znaczniki własności stosu oraz testy planu dla zasad usuwania.

**Odbiór.** Czysta kopia repozytorium po pobraniu zależności przechodzi testy lokalne i walidację Terraform. Żadne zasoby AWS nie są wymagane.

**Wynik lokalny.** [Polecenia fazy 1](testing.md#powtarzalny-start-z-czystego-repozytorium) przeszły na czystej kopii bez poświadczeń AWS. Plan z atrapą sprawdza cel, identyfikator stosu i znaczniki sprzątania. Testy flag usuwania konkretnych zasobów i kontrola pozostałości należą do fazy 3.

## 2. Lokalny przepływ danych · Local Data Pipeline

- [x] Przygotować odtwarzalne zestawy Raw NDJSON, w tym duplikaty, konflikt, opóźnienie, luki i zmianę czasu.
- [x] Zbudować worker Go dla Clean, adapter plików i zapis Parquet ZSTD według daty pomiaru UTC.
- [x] Zweryfikować schemat, sumy kontrolne, liczniki i odporność na zmianę kolejności plików.
- [x] Dodać opcjonalny test tego samego adaptera S3 z AWS Emulator. Zwykłe testy pozostają niezależne od emulatora.

**Odbiór.** Dla b29a z powtórzeniem cztery wiersze Raw dają trzy pomiary Clean. Konflikt pod jednym kluczem blokuje publikację.

**Wynik lokalny.** [Przebieg plikowy](testing.md#lokalny-przebieg-clean) i [test S3 w AWS Emulator](testing.md#aws-emulator) potwierdziły bilans 4 → 3 oraz brak manifestu sukcesu po konflikcie. Zweryfikowano też ponowienie po przerwanym zapisie, spóźnioną dostawę, odstępy przez północ UTC i granice doby ze zmianą czasu. Rzeczywiste S3, Glue, Athena i Batch pozostają w fazie 3.

## 3. Jezioro danych na AWS · AWS Data Lake

- [x] Zdefiniować backend Terraform dla dev, role IAM, prywatne S3, Glue Data Catalog, Athenę i izolowane wyniki zapytań.
- [x] Przygotować obraz Clean, ECR, Batch Fargate i logi w Terraformie. Przetestować limity i flagi usuwania na planach z atrapami.
- [x] Dodać rejestrację partycji w Go oraz [test dev](dev.md) z kontrolą celu, sieci, budżetu, wyników i sprzątaniem po błędzie.
- [ ] Wdrożyć ECR, AWS Batch na Fargate oraz jawnie zarządzane grupy logów CloudWatch. Sprawdzić dostęp sieciowy i budżet przed wdrożeniem.
- [ ] Uruchomić ten sam worker na danych testowych w S3 i sprawdzić odczyt Parquet w Athenie.
- [ ] Wykonać pierwszy test usuwania niepustego stosu zgodnie z [procedurą dev](terraform.md#usuwanie-dev). Sprawdzić pozostałości przez API i powtórzyć cykl pod tym samym identyfikatorem.

**Odbiór.** Wyniki odpowiadają fazie 2. Po usunięciu stosu można ponownie wdrożyć go pod tą samą nazwą bez ręcznego opróżniania bucketów i repozytoriów.

**Wynik lokalny.** Obraz linux/amd64 i test adaptera S3 w AWS Emulator potwierdziły 4 → 3. Testy z atrapami obejmują rejestrację i ponowienie w Glue, porównanie wyniku Atheny oraz odrzucanie niebezpiecznych planów usuwania. Odbiór AWS jest otwarty.

## 4. Analityka · Analytics Engine

- [x] Zaimplementować w Go wykrywanie postojów i grupowanie miejsc telefonu. Odtworzyć migawkę na moment zamknięcia dnia z zatwierdzonych partycji Clean.
- [x] Zaimplementować przejazdy, warianty tras i epizody współobecności.
- [x] Połączyć detektory w zadanie features z zapisem Parquet i odtwarzaniem historii wydania.
- [ ] Dodać trwały stan między dniami i selektywne odtwarzanie korekt po spóźnionej dostawie.
- [x] Utworzyć wspólne SELECT dotyczące profili, aktywności populacji i prognoz. Sprawdzić je lokalnie w Trino.
- [ ] Sprawdzić w Athenie zapytania i zgodność wyników. Uzupełnić profil zmian między oknami 28 dni.
- [x] Dodać modele bazowe i ocenę chronologiczną dla lokalnego przebiegu. Sprawdzić niezmienność prognoz celu po odcięciu ostatniej doby.
- [ ] Przeprowadzić pełną ocenę z podziałem 8 + 2 + 2 tygodnie.
- [x] Wyeksportować lokalne wycinki profili, dowodów i prognoz z [manifestem](publication.md).

**Odbiór.** Ten sam syntetyczny zestaw przechodzi od Raw do wydania lokalnie i na dev. Porównanie obejmuje klucze, wyniki, pokrycie i odwołania do dowodów.

**Wynik cząstkowy.** [Test lokalny](testing.md#wizyty-i-miejsca) potwierdził jedną wizytę przez północ, stabilne identyfikatory, odcięcie dostępności oraz zgodność przy zmianie kolejności obiektów i liczby fragmentów. Odbiór AWS z fazy 3 pozostaje otwarty.

## 5. Integracja usług · Full AWS Integration

- [x] Sprawdzić lokalnie integrację od Raw przez zadania Go i Trino do weryfikacji wydania. Przełączyć lokalny wskaźnik po sprawdzeniu wszystkich wycinków.

**Odbiór AWS odłożony.** Poniższe punkty wymagają osobnej pracy nad wdrożeniem i testów w dev. Dashboard może korzystać z lokalnego wydania.

- [x] Zdefiniować integracje Batch, Athena i Lambda w Step Functions Standard. Sprawdzić plany, izolację prób i warunkowe przełączenie S3 lokalnie.
- [x] Przygotować moduł MQTT → Firehose, [kontrakt HTTP API](../contracts/v1/endpoints.json), Cognito i hosting SPA. Zebrać [pomiary lokalne i model kosztów](aws-refactor.md).
- [ ] Potwierdzić w dev timeout, ponowienie, awarię i atomową publikację oraz zgodność wyników SQL z Trino.
- [ ] Przetestować pełną analitykę z gotowego S3 Raw, następnie osobno MQTT → IoT Core → Firehose → S3 Raw.
- [ ] Dodać alarmy i metryki wolumenu, odrzuceń, opóźnień, czasu wykonania, użycia zasobów i kosztu na milion obserwacji.
- [ ] Zmierzyć tydzień danych, następnie po sprawdzeniu budżetu pełne 84 dni. Sprawdzić sprzątanie także po przerwanym wykonaniu.

**Odbiór.** Obie ścieżki wejścia dają zgodne obserwacje po deduplikacji. Raport obejmuje jakość, koszt, skutki awarii i wynik kontroli AWS po destroy.

## 6. Dashboard 2D

- [x] Wyświetlić na podkładzie OpenStreetMap oś czasu, zagęszczenie populacji i prognozy.
- [x] Powiązać profile syntetycznych urządzeń z trasami, niepewnością GPS i dowodami. Umożliwić opcjonalne porównanie z truth.
- [x] Przenieść interfejs do Reacta i TypeScriptu. Zastosować Tailwind CSS i komponenty shadcn/ui w stylistyce Laytrace. Uruchomić React przez Vite z REST API w Go i stałym układem panelu oraz mapy.
- [x] Czytać opublikowane wycinki bez poświadczeń AWS w przeglądarce. Jeśli dojdą zasoby hostingu, objąć je tym samym cyklem usuwania dev.

**Odbiór lokalny.** [Dashboard](../dashboard/) korzysta z [REST API i wydania](publication.md#dashboard-i-rest-api) wskazanym przez `out/active`. Sprawdzono przejście od strefy do telefonu i próbek GPS przez lokalny serwer. Hosting i logowanie PKCE są zdefiniowane w opcjonalnym stosie aplikacji. Test logowania i izolacji odpowiedzi wymaga AWS. Pobranie wydania z AWS i weryfikacja po usunięciu dev pozostają do sprawdzenia przy odbiorze AWS.

## Dalszy plan · graf współobecności

Po fazie 4 możemy rozpocząć eksperyment na syntetycznych danych. Pozostaje on poza kryteriami odbioru sześciu faz MVP. Chcemy sprawdzić, które urządzenia regularnie tworzą grupy, co łączy różne grupy i jak ich skład zmienia się z tygodnia na tydzień. **Współobecność telefonów nie potwierdza znajomości ani rodzaju relacji między ludźmi.**

- [x] W zaufanej symulacji dodać tygodniowe grupy współobecności, tagi osób, historię, dowody i wspólny filtr dashboardu.

[Opis automatycznych grup osób](discovered-groups.md) obejmuje przejście od epizodów telefonów do tygodniowego członkostwa właścicieli, publikację wspólnego katalogu i integrację z dashboardem. Graf telefonów pozostaje źródłem dowodów.

### Analiza grafowa w Go

- [ ] Zbudować w pamięci workera graf dla wybranego okna czasu i `release_id`. Przy 100 telefonach mamy najwyżej 4950 nieuporządkowanych par. Węzeł oznacza telefon, a jedna nieskierowana krawędź zbiera epizody pary w tym oknie.
- [ ] Wykorzystać [tabele](data.md) `features.encounters` i `features.pair_day` oraz istniejące [reguły współobecności](analysis.md#4-powtarzalna-współobecność). Pokazać liczbę dni, czas w ruchu i na postoju, udział czasu razem we wspólnym czasie obserwacji i odwołania do epizodów. Przy zerowym wspólnym pokryciu pozostawić udział nieznany.
- [ ] Wykryć grupy, wspólnych sąsiadów i urządzenia łączące grupy. Porównać kolejne tygodnie przed wyłączeniem zatłoczonych epizodów i po nim. Przy spadku pokrycia GPS wstrzymać wniosek o zaniku połączenia.

**Sprawdzenie.** W [scenariuszu Jones i Alysa](demo.md) porównać ich parę z pasażerami obserwowanymi razem wyłącznie w metrze. Po odfiltrowaniu zatłoczonych przejazdów wskazać, które połączenia nadal mają dowody poza transportem. Dodać przypadek z luką GPS. Tylko osobna rola oceny może porównać wykryte grupy z syntetycznym `truth`.

### Publikacja i dashboard

- [ ] Dołączyć do [wydania](publication.md) odtwarzalne wycinki grafu z parametrami analizy i czasem odcięcia. S3 pozostaje źródłem danych dla wydania.
- [ ] Zsynchronizować graf z osią czasu mapy 2D. Umożliwić wybór telefonu, filtrowanie ruchu i postojów oraz przejście od krawędzi do konkretnych epizodów na mapie. Sprawdzić widok na pobranym wydaniu po usunięciu dev.

### Kolejne eksperymenty

- [ ] **Miejsca i przepływy.** Sprawdzić, które obszary miasta łączą grupy. Najpierw zdefiniować wspólne obszary przestrzenne, ponieważ `place_id` jest lokalny dla telefonu.
- [ ] **Prognozy.** Sprawdzić, czy cechy grafu poprawiają [prognozy ruchu populacji](prediction.md) względem modelu bazowego. Dla każdej prognozy odtworzyć graf wyłącznie z danych dostępnych w chwili decyzji.
- [ ] **Opcjonalny test Amazon Neptune po MVP.** Jeśli zapytania o pośrednie połączenia lub wykrywanie grup przekroczą ustalony budżet czasu lub pamięci, porównać odpowiednio Neptune Database lub Neptune Analytics z workerem Go na tym samym wydaniu. Zmierzyć zgodność wyników, czas importu i zapytań oraz pełny koszt testu. W dev sprawdzić [usunięcie zasobów i brak płatnych pozostałości](terraform.md#usuwanie-dev). Decyzję o wdrożeniu uzależnić od wyników porównania.
