# Zasady pracy w repozytorium

Przed implementacją przeczytaj [plan faz](docs/roadmap.md), [architekturę](docs/architecture.md), [zasady Go i SQL](docs/engineering.md), [plan testów](docs/testing.md) oraz przy zmianach infrastruktury [zasady Terraform](docs/terraform.md). Sprawdź w kodzie, które elementy planu już istnieją. Dokumenty w docs/simulator to archiwum opcjonalnego generatora.

- AWS jest docelowym środowiskiem. Kod aplikacji pisz w Go, infrastrukturę definiuj w Terraformie. Wykorzystuj natywne integracje Step Functions, katalog Glue i Athenę zgodnie z architekturą.
- Każda reguła ma jedną implementację. Współdziel pakiety Go, konfigurację i zapytania SELECT między środowiskami. Nie twórz lokalnych kopii detektorów, walidacji, prognoz ani produkcyjnego workflow.
- Pakiety domenowe nie czytają zmiennych środowiska, czasu systemowego, sieci ani AWS SDK. Przekazuj jawnie dane, parametry i czas odcięcia. Wstrzykuj zależności w punkcie startowym. Małe interfejsy definiuj przy konsumencie, kiedy potrzebna jest podmiana I/O.
- Produkcyjne adaptery używają AWS SDK for Go v2 i ról AWS. Pliki, małe atrapy oraz jawnie skonfigurowane lokalne endpointy są do testów. Domyślne testy działają bez poświadczeń AWS i bez emulatora.
- Opcjonalny profil AWS Emulator używa produkcyjnego adaptera S3 i wspólnych przypadków testowych. Zmieniaj wyłącznie konfigurację klienta. Przy braku lokalnego endpointu przerwij test bez przełączania na AWS. Nie uzależniaj zwykłych testów ani walidacji Terraform od emulatora.
- Zmiana kontraktu wymaga przykładów, sprawdzenia producenta i konsumenta oraz strategii zgodności wersji. Używaj wyłącznie danych syntetycznych w testach. Nie umieszczaj sekretów, surowych śladów ani stanu Terraform w Git i logach.
- Zmieniając zachowanie, dodaj test właściwego poziomu. Sprawdź ponowienia, błędy i granice czasowe, gdy dotyczą zmiany. Zachowuj możliwość odtworzenia małego przebiegu lokalnie od Raw do publikacji.
- Lokalne testy Terraform mają używać atrap dostawców i jawnego planu bez apply. Testy na AWS uruchamiaj oddzielnie w odizolowanym środowisku dev. Nie kieruj testów do produkcji.
- Obecnie wdrażaj wyłącznie `infra/envs/dev`. Dla wszystkich zasobów własnych dev jawnie ustawiaj `force_destroy = true` wszędzie, gdzie wspiera to dostawca. W pozostałych przypadkach stosuj odpowiednik lub udokumentowane sprzątanie. Dodawaj asercję planu i kontrolę braku płatnych pozostałości zgodnie z [procedurą usuwania dev](docs/terraform.md#usuwanie-dev). Nie obejmuj wymuszonym usuwaniem zasobów współdzielonych ani aktywnego backendu stanu.
- Przed zakończeniem podaj, co faktycznie sprawdzono, jakie testy nie były dostępne i które zachowania nadal wymagają AWS. Aktualizuj dokumentację wraz ze zmianami odpowiedzialności lub kontraktów.

## Gdzie umieszczać wspólną logikę

Przed zmianą ustal, który pakiet Go lub moduł Terraform odpowiada za daną funkcję. Tam skup implementację i testy jej reguł. W pozostałych miejscach ogranicz zmiany do przekazania danych, wywołania funkcji i obsługi wyniku. Przed zakończeniem przejrzyj cały diff pod kątem logiki powtórzonej u konsumentów.

### Go

- Umieszczaj reguły domenowe i klasyfikację błędów w pakiecie odpowiedzialnym za daną operację. Oddziel znaczenie błędu od sposobu przekazania go na zewnątrz.
- W punktach wejścia i adapterach tłumacz wynik na kontrakt konkretnego interfejsu. Dla każdej klasy błędu danej operacji wyznacz jedną warstwę odpowiedzialną za ponowienia.
- Dla operacji ze stanem jednej próby używaj typu z metodami w odpowiednim pakiecie wewnętrznym. Twórz osobną instancję na każde wykonanie. Unikaj globalnego stanu.
- Oddziel obserwowalność od sterowania wykonaniem. Rejestruj identyfikatory, czas i faktyczny wynik etapu, także przy błędzie. Nie uzależniaj domeny od logowania ani metryk.

### Terraform

- W `infra/modules/` umieszczaj definicje zasobów i reguły wspólne dla usług. W `infra/envs/dev/` konfiguruj backend, dostawcę, konto, region, sieć, budżet, limity i wybór usług. Root łączy moduły, przekazując wyjścia jednych jako wejścia drugich.
- Zasoby wspólne dla stosu definiuj raz. Zasoby i uprawnienia właściwe jednej usłudze utrzymuj w jej module. Między modułami przekazuj tylko potrzebne dane przez jawne wejścia i wyjścia.
- Dopóki istnieje tylko dev, nie twórz dodatkowych środowisk ani modułu kompozycji na zapas. Przy dodawaniu kolejnego środowiska wydziel powtarzalne połączenia usług do wspólnego modułu. Zachowaj osobne stany i zabezpieczenia środowisk. Przejrzyj ustawienia retencji i wymuszonego usuwania przed ponownym użyciem modułów poza dev.
- Bloki `moved` dodawaj tylko przy migracji adresów zasobów istniejących w stanie Terraform. Przy reorganizacji niewdrożonej infrastruktury pomiń je. Nie usuwaj istniejących migracji bez sprawdzenia, czy któryś stos nadal ich potrzebuje.
