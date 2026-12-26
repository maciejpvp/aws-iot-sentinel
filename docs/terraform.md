# Terraform · granice modułów i testy bez wdrożenia

[Architektura](architecture.md) · [Implementacja](engineering.md) · [Testy](testing.md)

Terraform jest jedynym źródłem definicji infrastruktury AWS. Na razie tworzymy wyłącznie środowisko dev. Nie zakładamy drugiego stosu ani konfiguracji produkcyjnej. Lokalne pliki testowe nie wymagają tworzenia osobnego stosu Terraform.

## Moduły według odpowiedzialności

| Moduł w infra/modules | Zasoby i wejścia | Wyjścia i sprawdzenia planu |
|---|---|---|
| lake | S3, prefiksy, retencja, szyfrowanie, katalog Glue, workgroup Athena | Lokalizacje i nazwy tabel, event_date w Clean, blokada publicznego dostępu, odrębne wyniki zapytań i truth |
| compute | Obraz ECR po digest, środowisko i kolejka Batch Fargate, definicja zadania, logi, istniejąca podsieć i grupa bezpieczeństwa dostarczona przez operatora lub root dev | Nazwa kolejki i ARN definicji, rozdzielone role wykonawcza i zadania, limity CPU, pamięci i czasu |
| workflow (faza 5) | Step Functions Standard, opcjonalny EventBridge Scheduler, role wywołań, integracje Athena i Batch | ARN maszyny, powiązania z właściwą kolejką, obsługa błędów i zakończenie bez publikacji po awarii |
| observability | Dashboard CloudWatch, alarmy usług, opcjonalny filtr publikacji i wspólny temat SNS | ARN tematu, warianty aplikacji i MQTT, okno UTC i cele alarmów |
| ingestion (faza 5) | Reguła IoT Core, uprawnienia urządzeń, Firehose, prefiks Raw i miejsce błędów | Temat, separator LF tylko w regule, bufor, brak konwersji, ograniczenie celu do Raw |
| function | Wspólna definicja Lambdy ARM64, przypisana rola i logi | ARN, integracja, flagi usuwania |
| api | HTTP API, trasy i uprawnienia z endpoints.json | Domena originu, autoryzacja JWT i unikalne trasy |
| auth | Cognito, grupy, klient bez sekretu i zakresy | Issuer, client ID, domena logowania |
| frontend | Prywatny S3, OAC, funkcja SPA i CloudFront | Domena strony, brak cache API |

[Opcje application oraz device_certificates i wymagane artefakty](aws-refactor.md). Zaczynamy od najmniejszego stosu umożliwiającego odczyt danych Clean. Przy pierwszym wdrożeniu zakładamy repozytorium ECR przed rejestracją zadania, publikujemy obraz i podajemy jego digest jako wejście definicji zadania. Dlatego [root dev](../infra/envs/dev/stack.tf) utrzymuje ECR w tym samym stanie co moduły lake i compute. Pierwszy plan ma `repository_only=true`, drugi dołącza oba moduły. Unikamy selektywnego apply z `-target`. Moduł wejścia MQTT można dołączyć po teście z gotowego jeziora. Nie tworzymy modułu dla każdej pojedynczej roli ani dla każdego bucketu. Konfiguracja urządzeń nie umieszcza prywatnych kluczy w stanie Terraform.

## Reguły projektowania

- Jedyny root aplikacji to `infra/envs/dev`. Konfiguruje dostawcę, backend i moduły. Każdy równoległy stos ma własny identyfikator i klucz stanu.
- Powtarzalne zasoby opisujemy mapą konfiguracji i `for_each`. Klucze są częścią adresów w stanie. Wspólne ustawienia pozostają przy zasobie, a różnice zapisujemy wprost w obiektach mapy. Zasoby o różnych zadaniach deklarujemy oddzielnie. Moduł grupuje jedną odpowiedzialność systemu.
- Zależności wyrażamy odwołaniem do zasobu. `depends_on` zachowujemy tam, gdzie odwołanie do ARN roli nie zapewnia gotowości jej polityki. `count` służy do włączania pojedynczych elementów stosu, np. aplikacji po etapie ECR.
- [Root dev](../infra/envs/dev/stack.tf) wybiera razem limity workera Batch i skanu Athena. Clean ma 2048 MiB, 600 s i 10 MiB na zapytanie. Wariant `application=true` ma 8192 MiB, 3600 s i 2 GiB na zapytanie. [Test E2E](dev.md#e2e-z-dashboardem) wymaga `application=true` i `e2e=true`. Ustawia 8192 MiB, 900 s, 128 MiB na zapytanie oraz 1800 s na workflow bez ponowień SubmitJob. Moduły `compute` i `lake` otrzymują odpowiednio `limits` i `scan_limit_bytes`.
- Funkcje sterujące wydaniem opisuje [mapa w workflow](../infra/modules/workflow/functions.tf). Klucz wybiera handler Go. [Definicja stanów](../infra/modules/workflow/states.tf) określa kolejność wywołań, a [polityka maszyny](../infra/modules/workflow/iam.tf) jej uprawnienia. Funkcje HTTP korzystają ze wspólnego [kontraktu tras](aws-refactor.md#api-i-tożsamość).
- Przypiąć Terraform z obsługą mock_provider, co najmniej 1.7, określić ograniczenia dostawców i wersje modułów zewnętrznych. Commitować pliki .terraform.lock.hcl dla rootów. Nie przechowywać w repozytorium stanu, planów z danymi środowiska ani poświadczeń.
- Moduły przyjmują jawne identyfikatory, nazwy, limity i prefiksy. Dane środowiskowe, np. identyfikatory podsieci, rozstrzyga root. Unikać odczytów aktywnego konta w środku modułu, kiedy wynik można przekazać jako wejście.
- Walidować typy, wartości dodatnie, zakresy, rozłączne prefiksy i dozwolone środowiska. Definicje Glue i schematy testów mają korzystać z tej samej wersjonowanej specyfikacji kolumn. Terraform nie powiela SQL ani logiki walidacji pomiarów.
- Środowisko testowe musi mieć jawny koszt maksymalnego przebiegu, limity współbieżności, politykę wygaszania i ścieżkę sprzątania. Domyślny pipeline PR nie ma uprawnień do wdrożenia. Workflow AWS używa krótkotrwałej roli, w CI preferujemy federację OIDC.

## Kontrole bez tworzenia zasobów

[Root dev](../infra/envs/dev/main.tf) wymaga zatwierdzonej pary konto–region, identyfikatora stosu, terminu kontroli UTC, sieci i budżetu. Dostawca ogranicza konto przez `allowed_account_ids`. Warunki końcowe źródeł danych blokują plan przy rozbieżności. [Testy](../infra/envs/dev/tests/) używają wartości syntetycznych. Sprawdzają znaczniki, oba etapy wdrożenia, limity, izolację danych, role i usuwalność zasobów.

[Procedura AWS](dev.md) oddziela katalog roboczy Terraform od lokalnej walidacji. [Tryb interaktywny](dev.md#szybki-start-z-logowaniem-w-przeglądarce) używa tych samych plików roota dev z lokalnym backendem w odizolowanym katalogu i zachowuje stan poza katalogiem tymczasowym. Dla tego trybu root tworzy własną grupę bezpieczeństwa z wyjściem HTTPS i bez reguł przychodzących. [Backend S3](../infra/envs/dev/backend.tf) dla jawnie skonfigurowanych przebiegów wymaga istniejącego bucketu poza stosem. Klucz stanu i blokada są osobne dla każdej kombinacji konta, regionu i StackId. `ExpiresAt` opisuje termin kontroli. Sam tag nie usuwa zasobów.

`make bootstrap` inicjalizuje root z `-backend=false -input=false -lockfile=readonly`. Po zmianie zależności powtórz ten krok. `make test-infra` uruchamia fmt, validate i test bez ponownego kontaktu z rejestrem. Dla kolejnych modułów stosujemy następujące kontrole.

1. `terraform fmt -check -recursive` dla infra.
2. Dla każdego roota i testowanego modułu wykonaj `terraform init -backend=false -input=false`, następnie [terraform validate](https://developer.hashicorp.com/terraform/cli/commands/validate). Inicjalizacja może pobierać moduły i dostawców, lecz nie wymaga skonfigurowania zdalnego stanu.
3. W dedykowanych zestawach modułów i ich połączeń wykonaj `terraform test` wyłącznie z [mock_provider](https://developer.hashicorp.com/terraform/language/tests/mocking) dla wszystkich użytych konfiguracji AWS i jawnym `command = plan` w każdym bloku run. Podstaw deterministyczne ARN i odczyty źródeł danych. Zestaw lokalny nie może zawierać operacji apply, rzeczywistych klientów ani odczytów aktywnego backendu.
4. Asercje pozytywne sprawdzają zasoby, wynikowe polityki i przepływ wyjść. Negatywne obejmują kolizję prefiksów, błędne limity i brak wymaganego obrazu. Osobno sprawdzić, że minimalny stos działa bez modułu ingestion.
5. W dev wykonać plan z prawdziwym dostawcą, zweryfikować zmiany i zastosować ten sam zatwierdzony plan. Zwykły plan z AWS może wymagać poświadczeń i odczytów API. Walidacja ani atrapy nie potwierdzają efektywnych polityk IAM, istniejącej sieci, limitów usług czy zgodności uruchomionego zadania.

Wdrożenie i testy integracyjne AWS mają osobne polecenie i workflow. Wyłączenie odświeżania stanu nie jest gwarancją pracy offline.

## Usuwanie dev

[Harmonogram](aws-refactor.md#automatyczny-start-i-zamrożenie-wejścia) nie obsługuje `force_destroy`. Skrypt sprawdza ARN, cel i rolę w planie, po czym wyłącza harmonogram przez `scheduler get-schedule` i `update-schedule` przed zatrzymaniem wykonań. Terraform usuwa harmonogram przed rolą z `force_detach_policies=true` i maszyną stanów. Grupa `default` jest współdzielona. Po destroy sprawdź `scheduler list-schedules` oraz role IAM. Samo osiągnięcie `expires_at` kończy planowe wywołania, a zasoby wymagają usunięcia.

Dla pełnej aplikacji zatrzymaj klientów MQTT, ręczne starty i ruch API. Zachowaj artefakty i parametry stosu do czasu usunięcia. [Skrypt](../tests/aws/cleanup.sh) wyłącza regułę, zatrzymuje wykonania Standard, zadania i zapytania. Usuwa robocze bazy potwierdzone udanym CREATE DATABASE we własnym workgroup. Jeśli usługa nadal zwraca aktywne wykonanie, ponów kontrolę przed destroy. Poczekaj na opróżnienie bufora Firehose. Terraform usuwa strumień przed S3, odłącza certyfikaty, usuwa polityki i Things. Certyfikaty przekazane z zewnątrz pozostają własnością wystawcy. Po teście wycofaj dedykowane certyfikaty u wystawcy.

Dystrybucja ma retain_on_delete=false. Po odłączeniu originów usuń przez Terraform funkcję SPA, OAC i prywatny bucket razem z obiektami force_destroy. Trasy, integracje i uprawnienia znikają razem z API, Lambdy i logi mają skip_destroy=false. Cognito usuwa klienta, grupy, domenę i pulę z kontami dev. Backend stanu i współdzielone reguły usługowe pozostają poza stosem. Sprawdź listy API także w CloudFront, Cognito, IoT, Lambda, Firehose, CloudWatch i Step Functions. Po opóźnieniu propagacji ponów kontrolę. Samo zniknięcie wpisów ze stanu nie potwierdza sprzątania.

[Monitoring wydania](observability.md) należy do tego samego stosu. Terraform usuwa alarmy przed tematem SNS i filtr metryki przed grupą logów aktywacji. Dashboard usuwa po dokładnej nazwie stosu. Te trzy nowe typy zasobów nie mają flagi `force_destroy`. Po destroy sprawdź `cloudwatch list-dashboards`, `sns list-topics`, alarmy i grupy logów w [kontroli pozostałości](../tests/aws/cleanup.sh). Usunięcie grupy usuwa powiązany filtr. Po wyłączeniu producenta metryki historyczne pozostają do wygaśnięcia w CloudWatch.

**Każdy własny zasób dev ma być usuwalny wraz z zawartością.** Wszędzie, gdzie dany typ zasobu obsługuje `force_destroy`, ustawiamy jawnie `force_destroy = true` od pierwszego wdrożenia. Dla pozostałych typów wybieramy właściwą opcję dostawcy albo jawny krok sprzątania. Dane testowe, artefakty i logi można bezpowrotnie usunąć. Wartości wymuszające usuwanie włączamy wyłącznie dla zasobów należących do dev.

| Zasób dev | Wymagana konfiguracja lub czynność |
|---|---|
| [S3](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket) | `force_destroy = true` na każdym własnym buckecie. Uwzględnić Raw, Clean, truth, wyniki Atheny, dane robocze, publikacje, stare wersje i znaczniki usunięcia. Przerwać niedokończone przesyłania wieloczęściowe. Nie włączać blokad retencji uniemożliwiających usunięcie. |
| [Athena workgroup](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/athena_workgroup) | `force_destroy = true`. Zatrzymać zapytania. Pliki wynikowe usuwamy razem z odpowiednim bucketem S3. |
| [ECR](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ecr_repository) | `force_delete = true`, również dla repozytorium zawierającego obrazy. Gdy ECR powstał w osobnym etapie wdrożenia, uwzględnić go w końcowym usuwaniu. |
| [CloudWatch Logs](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | Tworzyć własne grupy w Terraformie, ustawić `skip_destroy = false` i krótką retencję awaryjną. Usunąć również własne alarmy i dashboardy. |
| [Role IAM](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | Dla ról należących wyłącznie do stosu ustawić `force_detach_policies = true`. Utrzymać uprawnienia potrzebne do opróżnienia zasobów do końca operacji. |
| Batch, Step Functions, IoT Core, Firehose | Wstrzymać źródła nowych zadań i publikacji. Zakończyć wykonania i osobno sprawdzić zadania Batch. Usunąć strumienie przed bucketami docelowymi. Odłączyć i usunąć testowe certyfikaty oraz pozostałe zasoby urządzeń utworzone na potrzeby testu. |
| Glue i sieć | Usunąć również tabele i partycje utworzone w czasie pracy. Sprawdzić własne interfejsy sieciowe, NAT Gateway, publiczne adresy IPv4 i płatne endpointy, jeśli powstały. Nie usuwać istniejącej sieci współdzielonej. |

Weryfikujemy obsługiwane argumenty w przypiętej wersji dostawcy. Nie używamy `prevent_destroy` ani ochrony przed usunięciem dla zasobów tymczasowych. Zasoby bez odpowiedniej flagi muszą mieć opisaną kolejność usuwania. Jeśli usługa wymusza okres oczekiwania, raportujemy pozostałość i termin ponownej kontroli.

### Granice stosu i stan

Każdy stos ma dozwolone konto, region, identyfikator oraz znaczniki Project, Environment, StackId i ExpiresAt tam, gdzie są obsługiwane. Przed usuwaniem zapisujemy poza stosem listę identyfikatorów z Terraform i zasobów utworzonych przez aplikację. Nie usuwamy zasobów tylko na podstawie prefiksu nazwy. Zasoby wspólne odczytujemy jako istniejące zależności.

Preferujemy istniejący szyfrowany backend z blokadą stanu. Jeżeli powstanie dedykowany backend AWS dla dev, jego zasoby należą do oddzielnego stosu bootstrap i mogą generować koszty po usunięciu aplikacji. Do pełnego zamknięcia dev najpierw niszczymy stos aplikacji, weryfikujemy AWS i przenosimy potrzebny stan poza usuwany backend. Dopiero wtedy usuwamy dedykowany bootstrap z niezależnego stanu, łącznie z wersjami plików. Nigdy nie usuwamy aktywnego ani współdzielonego backendu.

### Cykl deploy → destroy

1. **Przed wdrożeniem** sprawdzić konto, region i identyfikator stosu. W testach planu z atrapami sprawdzić flagi dla wszystkich instancji zasobów. Brak wymaganej flagi lub włączona ochrona przed usunięciem blokuje zmianę.
2. **Po wdrożeniu** wykonać test z niepustym bucketem, obrazem ECR, logami i wynikiem zapytania Athena. Przed usuwaniem wyeksportować potrzebny raport poza stos.
3. **Przed destroy** wyłączyć dopływ danych i harmonogramy, zatrzymać lub zakończyć zadania oraz sprawdzić, czy usługi nie zapisują ponownie obiektów. Usunąć zależności tworzone poza stanem Terraform w granicach danego StackId.
4. **Usunięcie** wykonać po sprawdzeniu planu zniszczenia dla właściwego stanu dev. W CI uruchamiać sprzątanie także po nieudanym wdrożeniu lub teście. Dla przerwanego CI przewidzieć niezależną kontrolę wygasłych stosów.
5. **Kontrola końcowa** porównać stan Terraform i odpowiedzi właściwych API AWS z zapisaną listą. Uwzględnić zasoby bez tagów i artefakty spoza stanu. Ponawiać kontrolę przez ograniczony czas dla operacji asynchronicznych. Sprawdzić również zasoby bootstrap przy pełnym zamknięciu.
6. **Kryterium odbioru** to brak aktywnych lub płatnych pozostałości należących do usuwanego stosu. Pusty stan Terraform sam nie wystarcza. Pozostałość, brak uprawnień do kontroli lub przekroczony czas oznacza nieudane sprzątanie. Raport podaje identyfikator, region, przyczynę i następny krok. Ponowienie sprzątania musi być bezpieczne. Po pozytywnej kontroli sprawdzić ponowny deploy i destroy pod tym samym identyfikatorem.
