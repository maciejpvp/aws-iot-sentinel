# Test jeziora danych w AWS dev

[Roadmapa](roadmap.md) · [Testy lokalne](testing.md) · [Usuwanie dev](terraform.md#usuwanie-dev)

**To jest płatny test z usunięciem danych.** Wykonuj go wyłącznie w wydzielonym dev, po zatwierdzeniu celu i maksymalnego kosztu. Do pracy bez AWS wystarczą `make bootstrap`, `make test`, `make test-infra` i opcjonalnie `make test-emulator`.

## Szybki start z logowaniem w przeglądarce

W terminalu bez ustawionych zmiennych celu `DEV_*`, na wydzielonym koncie dev, uruchom w katalogu repozytorium

```sh
aws login
make test-aws-e2e
```

Jeśli sesja jest aktywna, wystarczy drugie polecenie. Wymagane są tymczasowe dane użytkownika IAM lub roli, AWS CLI v2 obsługujące `aws login`, narzędzia z sekcji poniżej oraz Node.js 20+, npm, OpenSSL, GNU timeout i działająca piaskownica Chromium. Skrypt instaluje przypiętą wersję Playwright i potrzebny Chromium. Nie używa konta root ani stałych kluczy.

[Tryb interaktywny](../tests/aws/interactive.sh) odczytuje tożsamość w STS i wybiera domyślną podsieć z wolnymi adresami w domyślnym VPC we Frankfurcie. Sprawdza trasę do Internet Gateway przed wdrożeniem. Przeczytaj ARN, region i losowy identyfikator stosu. Wpisz dokładnie wyświetlone `e2e/ACCOUNT/eu-central-1/STACK` tylko dla zatwierdzonego konta dev. Brak lub błąd potwierdzenia przerywa przebieg. Oszacowanie to 0,25 USD, próg akceptacji 1 USD. Żadna z tych kwot nie blokuje naliczania opłat.

Terraform tworzy dla zadań tymczasową grupę bezpieczeństwa bez ruchu przychodzącego i z wyjściem TCP 443. Usuwa ją razem ze stosem. Użytkownik potrzebuje uprawnień wdrażania i usuwania, w tym do grupy bezpieczeństwa. Przy pierwszym użyciu [Batch może utworzyć rolę usługową](https://docs.aws.amazon.com/batch/latest/userguide/using-service-linked-roles-batch-general.html), co wymaga uprawnienia `iam:CreateServiceLinkedRole`. Rola jest wspólna dla konta i pozostaje po teście.

Ten wariant korzysta z lokalnego stanu zamiast wspólnego backendu S3. Chroń katalog `out/dev/ACCOUNT/eu-central-1/STACK/` ze stanem i kopią zapasową. Stan zawiera dane infrastruktury i nie jest szyfrowany przez Terraform. Zachowaj go do potwierdzenia sprzątania. Po przerwaniu uruchom w tym samym repozytorium, na tym samym koncie, z identyfikatorem podanym przy starcie

```sh
DEV_STACK_ID=e2e-0123abcd make cleanup-aws
```

Potwierdź wyświetlony cel usuwania. Jeśli lokalny stan został utracony, nie uruchamiaj kolejnego testu w celu sprzątania. Ustal własność pozostałych zasobów zgodnie z procedurą na dole strony.

## Wybór celu ze wspólnym stanem S3

Użyj wersji Go i Terraform z repozytorium, AWS CLI v2, Bash, jq oraz Dockera z BuildKit dla linux/amd64. [Skrypt](../tests/aws/dev.sh) zakłada uruchomienie z katalogu repozytorium. Ustaw zmienne poza Git, bez plików automatycznie ładowanych przez Terraform.

| Zmienna | Znaczenie |
|---|---|
| `DEV_ACCOUNT_ID`, `DEV_REGION` | Zatwierdzone 12 cyfr i region dev w standardowej partycji AWS |
| `DEV_STACK_ID` | Do 12 małych liter ASCII, cyfr i wewnętrznych łączników. Jeden wykonawca na identyfikator |
| `DEV_ROLE_ARN` | ARN dedykowanej roli wdrożeniowej. Lokalnie wcześniej uzyskaj jej krótkotrwałą sesję. Skrypt sprawdza konto i nazwę roli w STS |
| `DEV_STATE_BUCKET` | Istniejący prywatny bucket stanu na tym koncie i w tym regionie z włączonym wersjonowaniem |
| `DEV_NETWORK_JSON` | Obiekt z `subnet_id`, `security_group_id` oraz logicznym `assign_public_ip` |
| `DEV_BUDGET_JSON` | Obiekt z dodatnimi liczbami `estimated_usd` i `maximum_usd` dla jednego całego cyklu. Oszacowanie musi mieścić się w limicie |

[Backend S3](https://developer.hashicorp.com/terraform/language/backend/s3) szyfruje stan i używa blokady `.tflock`. Klucz to `aws-iot-sentinel/dev/ACCOUNT/REGION/STACK/terraform.tfstate`. Uprawnienia do stanu ogranicz do tego klucza, listowania właściwego prefiksu i obsługi blokady. Nie dodawaj tego bucketu do stosu. Wersje stanu są kosztem wspólnego backendu po zakończeniu testu. Blokada zabezpiecza operacje Terraform, a cały cykl wymaga wyłącznego użycia StackId. Nie uruchamiaj go jednocześnie lokalnie i w CI.

Rola wdrożeniowa potrzebuje uprawnień do tworzenia i usuwania zasobów [roota](../infra/envs/dev/stack.tf) i jego modułów, przekazywania obu ról zadania do ECS, publikacji obrazu oraz operacji testu i kontroli opisanych w [smoke.sh](../tests/aws/smoke.sh) i [cleanup.sh](../tests/aws/cleanup.sh). Ogranicz zarządzanie rolami do własnych ról dev i zastosuj granicę uprawnień zgodną z zasadami konta. Potrzebne są też odczyty sieci, listowanie zasobów w usługach, obsługa zawartości bucketów stosu oraz istniejąca rola usługowa `AWSServiceRoleForBatch`. Rola wykonawcza kontenera pobiera obraz i pisze logi. Rola zadania korzysta tylko z prefiksów danych i katalogu Clean. Nie dostaje dostępu do truth ani wyników Atheny.

## Sieć i koszt

Przed wdrożeniem sprawdź wolny adres w podsieci, wspólny VPC, wyjście HTTPS oraz brak zbędnych reguł przychodzących. W trybie publicznym wymagamy trasy do Internet Gateway. W prywatnym używamy istniejącego NAT Gateway lub [endpointów VPC](https://docs.aws.amazon.com/cli/latest/reference/ec2/describe-vpc-endpoints.html) dla ECR API, ECR Docker, S3, Logs i Glue. Skrypt sprawdza te warunki wstępnie. Sprawdź również DNS, tablice tras S3, reguły endpointów, ACL i ich polityki. Dopiero rzeczywiste zadanie potwierdza łączność. Stos nie tworzy NAT, VPC, endpointów ani grup bezpieczeństwa.

Przygotuj oszacowanie dla wybranego regionu. Uwzględnij czas [Fargate](https://docs.aws.amazon.com/batch/latest/userguide/fargate-job-definitions.html) z pobraniem obrazu, IPv4 lub transfer przez istniejącą sieć, ECR, operacje i dane S3, Glue, logi i Athenę. Założenia testu to jedno zadanie, 1 vCPU, 2 GiB pamięci, jedna próba, 9 minut pracy workera, timeout Batch 600 s oraz jedno zapytanie z [limitem skanu](https://docs.aws.amazon.com/athena/latest/ug/workgroups-setting-control-limits-cloudwatch.html) 10 MiB. Osobno uwzględnij ewentualne opóźnienie sprzątania. Kontrola budżetu porównuje dwie zatwierdzone wartości. Nie pobiera cen ani nie ogranicza rachunku konta.

## Jeden cykl

Po zatwierdzeniu powyższych parametrów i skonfigurowaniu sesji uruchom

```sh
DEV_CONFIRM="cycle/$DEV_ACCOUNT_ID/$DEV_REGION/$DEV_STACK_ID" make test-aws
```

1. Skrypt sprawdza tożsamość, backend, brak poprzedniego stosu, budżet i sieć. Buduje obraz przed utworzeniem ECR. Plany wdrożenia odrzucają aktualizację i usuwanie istniejących zasobów. Terraform stosuje sprawdzony plik planu.
2. Pierwszy plan tworzy ECR. Po publikacji obrazu drugi plan wiąże definicję zadania z konkretnym digestem. Dwa kroki pozwalają użyć docelowego obrazu już przy pierwszej rejestracji zadania.
3. Test odtwarza lokalne b29a, wysyła dwa syntetyczne obiekty i manifesty do S3, uruchamia Batch i sprawdza [logi](https://docs.aws.amazon.com/batch/latest/userguide/using_awslogs.html), manifest, lokalizację partycji Glue, Parquet i wynik zapytania. Wymaga 4 wierszy Raw, 3 Clean, 1 duplikatu i zgodności z [przebiegiem lokalnym](testing.md#ci-i-wdrożenia-dev).
4. Po rozpoczęciu wdrożenia wyjście ze skryptu uruchamia sprzątanie również po awarii. Raport w `out/dev/ACCOUNT/REGION/STACK/` zawiera identyfikatory, dostępne liczniki, manifest Clean, liczbę zeskanowanych bajtów i wynik kontroli. Plany, klienckie dane logowania, Parquet i wiersze Atheny pozostają w prywatnym katalogu tymczasowym usuwanym przy wyjściu.

[Workflow AWS dev cycle](../.github/workflows/dev.yml) wymaga ręcznego uruchomienia z main. Skonfiguruj zmienne z tabeli w chronionym środowisku GitHub `dev`, ogranicz gałęzie i ustaw zatwierdzenie środowiska. Zaufanie roli OIDC ogranicz do tego repozytorium i środowiska. W polu `confirmation` podaj konkretną wartość `cycle/ACCOUNT/REGION/STACK` albo `cleanup/ACCOUNT/REGION/STACK`. Raport jest przechowywany przez 7 dni. PR nie uruchamia tej ścieżki.

## E2E z dashboardem

Poniższa konfiguracja ręczna dotyczy wspólnego backendu S3. Użyj oddzielnego konta dev i nowego identyfikatora `e2e-*` na każdy przebieg. Wymagane są zmienne z tabeli, region `eu-central-1`, istniejąca podsieć z trasą do Internet Gateway, `assign_public_ip=true` i grupa bezpieczeństwa bez reguł przychodzących. Zapewnij sesję wystarczającą również na usuwanie CloudFront i Batch. Rola potrzebuje dodatkowo zarządzania zasobami aplikacji, uruchomienia i zatrzymania Step Functions oraz zarządzania użytkownikiem testowym Cognito. Nie włączaj historii AWS CLI ani śledzenia poleceń z sekretami.

Przygotuj Node.js 20+, npm, OpenSSL, GNU timeout i Chromium z działającą piaskownicą. Te polecenia pobierają narzędzia lokalnie, bez wdrażania do AWS.

```sh
npm --prefix tests/aws/browser ci --ignore-scripts --no-audit --no-fund
tests/aws/browser/node_modules/.bin/playwright-core install chromium --only-shell
node tests/aws/browser/check.mjs preflight
bash tests/aws/guards.sh
```

**Płatny start** po skonfigurowaniu celu i oszacowaniu kosztów. Skrypt akceptuje tylko `0.25 <= estimated_usd <= maximum_usd <= 1`. Są to deklaracje operatora w USD. Jeśli oszacowanie przekracza zakres, zrezygnuj z testu. Skrypt nie ustawia limitu rozliczeń AWS.

```sh
DEV_CONFIRM="e2e/$DEV_ACCOUNT_ID/$DEV_REGION/$DEV_STACK_ID" make test-aws-e2e
```

1. Przed pierwszym apply skrypt buduje aplikację, sprawdza start Chromium, pusty stan i brak kolizji nazw. Oba zapisane plany przechodzą [kontrolę zasobów](../tests/aws/create.jq). Nie ma harmonogramu ani wyzwalania workflow po zapisie do S3.
2. Do S3 trafia ustalony zestaw syntetyczny z 25 osobami i 7 dniami, 759 plików do 48 MiB. Jedno wykonanie Standard obejmuje Clean, Features, analitykę Glue i Athena, Export i aktywację. Limit workflow wynosi 30 minut. W teście E2E każda Lambda API ma najwyżej 1024 MiB ze względu na [niższe limity nowych kont](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html). Trzy zadania Batch mają po jednej próbie, 1 vCPU, 8 GiB i po 900 s na wykonanie. Czas uruchamiania kontenera jest dodatkowy. Athena wykonuje 29 poleceń po kolei z limitem skanu 128 MiB na zapytanie. Ponowienia Atheny zachowują token zapytania.
3. [Chromium](../tests/aws/browser/check.mjs) sprawdza odmowę anonimowego dostępu do API, logowanie Cognito z PKCE przez CloudFront, dane wydania z 281 608 wierszami Clean i widoczność mapy. Test działa bez okna, przez maksymalnie 150 s. Skrypt tworzy tymczasowe konto bez wysyłania wiadomości i usuwa je po próbie. Po zakończeniu od razu sprząta stos. W raporcie sprawdź pliki `dashboard` i `cleanup`.

### Wariant z MQTT

Dodatkowo przygotuj `mosquitto_pub`, dedykowany aktywny certyfikat IoT w tym samym koncie i regionie bez przypiętych polityk i urządzeń, jego `DEV_MQTT_CERT_ARN` oraz ścieżki `DEV_MQTT_CERT`, `DEV_MQTT_KEY`, `DEV_MQTT_CA` poza repozytorium. Zamiast poprzedniego polecenia uruchom jeden cykl

```sh
DEV_CONFIRM="e2e-mqtt/$DEV_ACCOUNT_ID/$DEV_REGION/$DEV_STACK_ID" make test-aws-e2e-mqtt
```

Ten wariant dodatkowo publikuje jedną wiadomość QoS 1 i sprawdza jej dostarczenie przez IoT Core i Firehose do S3. Następnie uruchamia [Prepare z odcięciem](aws-refactor.md#automatyczny-start-i-zamrożenie-wejścia) i sprawdza dla tego samego pomiaru godzinę, jeden telefon i jedną urządzeniominutę w eksporcie Athena `hourly`. Pojedynczy telefon pozostaje poniżej progu publikacji grupy. Przebieg MQTT ma `activate=false`. Dashboard nadal sprawdza osobny zestaw 25 osób. W budżecie i czasie sesji uwzględnij dwa wykonania Standard po maksymalnie 30 minut, łącznie sześć zadań Batch i dwa zestawy zapytań. Harmonogram pozostaje wyłączony podczas tego testu. Stos usuwa powiązania, pozostawia certyfikat operatora.

### Ryzyko kosztów

Uwzględnij też pobranie obrazu, IPv4, transfer, logi i alarmy, wywołania Step Functions, Lambda, API Gateway, Cognito, CloudFront oraz opcjonalne IoT i Firehose. Ograniczenia klienta testowego nie blokują obcego ruchu do publicznych adresów CloudFront, Cognito i API. [Limit skanu](https://docs.aws.amazon.com/athena/latest/ug/workgroups-setting-control-limits-cloudwatch.html) dotyczy pojedynczego zapytania i możliwe są opłaty za dane zeskanowane przed anulowaniem. [Alert budżetowy](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) może nadejść z opóźnieniem. Po awarii procesu, SIGKILL, utracie połączenia lub sesji zasoby mogą zostać. `ExpiresAt` jest tagiem, nie uruchamia usuwania.

## Diagnostyka

Jeśli Terraform zgłosi błąd podczas stosowania planu, skrypt zapisze podsumowanie pierwszego błędu w katalogu raportu jako `deploy-error.txt` lub `destroy-error.txt`. Po automatycznym sprzątaniu powtórzy podsumowanie i ścieżkę. Raport zawiera tylko rozpoznane pola, m.in. kod AWS, operację i typ zasobu. Pełny komunikat pozostaje wyłącznie w terminalu.

## Sprzątanie i przerwanie

[Kontrola planu usuwania](../tests/aws/destroy.jq) ogranicza operacje do zasobów właściwego stanu, typów i dokładnych nazw. Dla zasobów z tagami wymaga też znaczników właściciela. Skrypt zapisuje identyfikatory, zatrzymuje zadania i zapytania, usuwa partycje aplikacji i przerywa transfery wieloczęściowe. Terraform usuwa stos z zawartością bucketów i ECR. Skrypt kontroluje pusty stan oraz S3, ECR, Glue, Athenę, Batch, aktywne definicje, logi i role przez API. Dla znanych adresów zadań sprawdza również interfejsy w podsieci. Ponawia kontrolę do 20 razy w odstępach 6 s. Nie usuwa współdzielonej sieci ani backendu.

Brak potwierdzenia `cleanup`, błąd API lub niepusty plik `remaining` oznaczają niepełną kontrolę. Po utracie runnera, wygaśnięciu sesji albo przekroczeniu czasu zweryfikuj, że poprzedni proces już nie działa. Porównaj stan i raport z zasobami w regionie. Z odnowioną sesją i tymi samymi zmiennymi ponów samo sprzątanie

```sh
DEV_CONFIRM="cleanup/$DEV_ACCOUNT_ID/$DEV_REGION/$DEV_STACK_ID" make cleanup-aws
```

Niezależnie od CI sprawdź stos po upływie `ExpiresAt` (2 h od startu), jeśli nie ma potwierdzenia. Porównaj tagi `Project=aws-iot-sentinel`, `Environment=dev`, `StackId` i klucz stanu. Uwzględnij zasoby bez tagów i przerwane operacje. Zasób widoczny poza stanem wymaga ustalenia własności i naprawienia stanu przed usunięciem. Nigdy nie usuwaj po samym prefiksie. Retencja logów 1 dzień i wygaszanie obiektów S3 po 2 dniach są zabezpieczeniami awaryjnymi. Znacznik i retencja nie zastępują destroy.

**Odbiór fazy 3** wymaga dwóch udanych cykli z tym samym StackId i odrębnymi raportami, bez ręcznego opróżniania zasobów. Przed drugim przebiegiem potwierdź wynik pierwszego i budżet kolejnego.
