# Plan implementacji · aws-iot-sentinel

[Projekt](../README.md) · [Zasady kodu](engineering.md) · [Testy](testing.md) · [Usuwanie dev](terraform.md#usuwanie-dev)

Na razie budujemy tylko **dev**. Każda faza ma sprawdzalny wynik. Od pierwszego wdrożenia na AWS częścią odbioru jest cykl **deploy → test → destroy → kontrola pozostałości**. Wszystkie dane stosu dev są tymczasowe.

## 1. Fundamenty projektu · Project Foundation

- [x] Utworzyć moduł Go i strukturę repozytorium według [planu pakietów](engineering.md). Przypiąć wersje narzędzi i zależności.
- [x] Przygotować Makefile, kontrolę formatowania, testy Go, walidację kontraktów i CI dla PR bez poświadczeń AWS.
- [x] Zdefiniować kontrakty telemetrii, manifestu i tabel v1 oraz małe syntetyczne przykłady.
- [x] Założyć root Terraform w `infra/envs/dev`, walidację konta i regionu, znaczniki własności stosu oraz testy planu dla zasad usuwania.

**Odbiór.** Czysta kopia repozytorium po pobraniu zależności przechodzi testy lokalne i walidację Terraform. Żadne zasoby AWS nie są wymagane.

**Wynik lokalny.** [Polecenia fazy 1](testing.md#powtarzalny-start-z-czystego-repozytorium) przeszły na czystej kopii bez poświadczeń AWS. Plan z atrapą sprawdza cel, identyfikator stosu i znaczniki sprzątania. Testy flag usuwania konkretnych zasobów oraz sprawdzenie pozostałości w AWS rozpoczną się w fazie 3.

## 2. Lokalny przepływ danych · Local Data Pipeline

- [ ] Przygotować odtwarzalne zestawy Raw NDJSON, w tym duplikaty, konflikt, opóźnienie, luki i zmianę czasu.
- [ ] Zbudować worker Go dla Clean, adapter plików i zapis Parquet ZSTD według daty pomiaru UTC.
- [ ] Zweryfikować schemat, sumy kontrolne, liczniki i odporność na zmianę kolejności plików.
- [ ] Dodać opcjonalny test tego samego adaptera S3 z AWS Emulator. Zwykłe testy pozostają niezależne od emulatora.

**Odbiór.** Dla b29a z powtórzeniem cztery wiersze Raw dają trzy pomiary Clean. Konflikt pod jednym kluczem blokuje publikację.

## 3. Jezioro danych na AWS · AWS Data Lake

- [ ] Skonfigurować stan Terraform dla dev, role IAM, S3, Glue Data Catalog, Athenę i izolowane wyniki zapytań.
- [ ] Wdrożyć ECR, AWS Batch na Fargate oraz jawnie zarządzane grupy logów CloudWatch. Sprawdzić dostęp sieciowy i budżet przed wdrożeniem.
- [ ] Uruchomić ten sam worker na danych testowych w S3 i sprawdzić odczyt Parquet w Athenie.
- [ ] Wykonać pierwszy test usuwania niepustego stosu zgodnie z [procedurą dev](terraform.md#usuwanie-dev).

**Odbiór.** Wyniki odpowiadają fazie 2. Po usunięciu stosu można ponownie wdrożyć go pod tą samą nazwą bez ręcznego opróżniania bucketów i repozytoriów.

## 4. Analityka · Analytics Engine

- [ ] Zaimplementować w Go postoje, grupowanie miejsc, przejazdy i epizody współobecności.
- [ ] Utworzyć wspólne zapytania SQL dla Trino i Atheny dotyczące profili, aktywności populacji i prognoz.
- [ ] Dodać ocenę chronologiczną, modele bazowe oraz test braku wpływu przyszłych obserwacji na wcześniejsze decyzje.
- [ ] Wyeksportować profile, dowody i prognozy zgodnie z [kontraktem publikacji](publication.md).

**Odbiór.** Ten sam syntetyczny zestaw przechodzi od Raw do wydania lokalnie i na dev. Porównanie obejmuje klucze, wyniki, pokrycie i odwołania do dowodów.

## 5. Integracja usług · Full AWS Integration

- [ ] Połączyć zadania Batch i zapytania Athena w Step Functions. Obsłużyć timeout, ponowienie, awarię i atomową publikację.
- [ ] Przetestować pełną analitykę z gotowego S3 Raw, następnie osobno MQTT → IoT Core → Firehose → S3 Raw.
- [ ] Dodać alarmy i metryki wolumenu, odrzuceń, opóźnień, czasu wykonania, użycia zasobów i kosztu na milion obserwacji.
- [ ] Zmierzyć tydzień danych, następnie po sprawdzeniu budżetu pełne 84 dni. Sprawdzić sprzątanie także po przerwanym wykonaniu.

**Odbiór.** Obie ścieżki wejścia dają zgodne obserwacje po deduplikacji. Raport obejmuje jakość, koszt, skutki awarii i wynik kontroli AWS po destroy.

## 6. Dashboard 2D

- [ ] Wyświetlić na podkładzie OpenStreetMap oś czasu, zagęszczenie populacji i prognozy.
- [ ] Powiązać profile syntetycznych urządzeń z trasami, niepewnością GPS i dowodami. Umożliwić opcjonalne porównanie z truth.
- [ ] Czytać opublikowane wycinki bez poświadczeń AWS w przeglądarce. Jeśli dojdą zasoby hostingu, objąć je tym samym cyklem usuwania dev.

**Odbiór.** Użytkownik przechodzi od agregatu do obserwacji źródłowych. Lokalnie pobrane wydanie można przeglądać po usunięciu infrastruktury dev.
