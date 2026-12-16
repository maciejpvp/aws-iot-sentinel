# Zasady pracy w repozytorium

Przed implementacją przeczytaj [architekturę](docs/architecture.md), [zasady Go i SQL](docs/engineering.md), [plan testów](docs/testing.md) oraz przy zmianach infrastruktury [zasady Terraform](docs/terraform.md). Projekt jest obecnie specyfikacją. Opisane katalogi i polecenia powstaną wraz z implementacją. Dokumenty w docs/simulator to archiwum opcjonalnego generatora.

- AWS jest docelowym środowiskiem. Kod aplikacji pisz w Go, infrastrukturę definiuj w Terraformie. Wykorzystuj natywne integracje Step Functions, katalog Glue i Athenę zgodnie z architekturą.
- Każda reguła ma jedną implementację. Współdziel pakiety Go, konfigurację i zapytania SELECT między środowiskami. Nie twórz lokalnych kopii detektorów, walidacji, prognoz ani produkcyjnego workflow.
- Pakiety domenowe nie czytają zmiennych środowiska, czasu systemowego, sieci ani AWS SDK. Przekazuj jawnie dane, parametry i czas odcięcia. Wstrzykuj zależności w punkcie startowym. Małe interfejsy definiuj przy konsumencie, kiedy potrzebna jest podmiana I/O.
- Produkcyjne adaptery używają AWS SDK for Go v2 i ról AWS. Pliki, małe atrapy oraz jawnie skonfigurowane lokalne endpointy są do testów. Domyślne testy działają bez poświadczeń AWS i bez emulatora.
- Opcjonalny profil AWS Emulator używa produkcyjnego adaptera S3 i wspólnych przypadków testowych. Zmieniaj wyłącznie konfigurację klienta. Przy braku lokalnego endpointu przerwij test bez przełączania na AWS. Nie uzależniaj zwykłych testów ani walidacji Terraform od emulatora.
- Zmiana kontraktu wymaga przykładów, sprawdzenia producenta i konsumenta oraz strategii zgodności wersji. Używaj wyłącznie danych syntetycznych w testach. Nie umieszczaj sekretów, surowych śladów ani stanu Terraform w Git i logach.
- Zmieniając zachowanie, dodaj test właściwego poziomu. Sprawdź ponowienia, błędy i granice czasowe, gdy dotyczą zmiany. Zachowuj możliwość odtworzenia małego przebiegu lokalnie od Raw do publikacji.
- Lokalne testy Terraform mają używać atrap dostawców i jawnego planu bez apply. Testy na AWS uruchamiaj oddzielnie w wyznaczonym sandboxie. Nie kieruj testów do produkcji.
- Przed zakończeniem podaj, co faktycznie sprawdzono, jakie testy nie były dostępne i które zachowania nadal wymagają AWS. Aktualizuj dokumentację wraz ze zmianami odpowiedzialności lub kontraktów.
