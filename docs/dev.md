# Test jeziora danych w AWS dev

[Roadmapa](roadmap.md) · [Testy lokalne](testing.md) · [Usuwanie dev](terraform.md#usuwanie-dev)

**To jest płatny test z usunięciem danych.** Wykonuj go wyłącznie w wydzielonym dev, po zatwierdzeniu celu i maksymalnego kosztu. Do pracy bez AWS wystarczą `make bootstrap`, `make test`, `make test-infra` i opcjonalnie `make test-emulator`.

## Wybór celu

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

## Sprzątanie i przerwanie

[Kontrola planu usuwania](../tests/aws/destroy.jq) ogranicza operacje do zasobów właściwego stanu, typów i dokładnych nazw. Dla zasobów z tagami wymaga też znaczników właściciela. Skrypt zapisuje identyfikatory, zatrzymuje zadania i zapytania, usuwa partycje aplikacji i przerywa transfery wieloczęściowe. Terraform usuwa stos z zawartością bucketów i ECR. Skrypt kontroluje pusty stan oraz S3, ECR, Glue, Athenę, Batch, aktywne definicje, logi i role przez API. Dla znanych adresów zadań sprawdza również interfejsy w podsieci. Ponawia kontrolę do 20 razy w odstępach 6 s. Nie usuwa współdzielonej sieci ani backendu.

Brak potwierdzenia `cleanup`, błąd API lub niepusty plik `remaining` oznaczają niepełną kontrolę. Po utracie runnera, wygaśnięciu sesji albo przekroczeniu czasu zweryfikuj, że poprzedni proces już nie działa. Porównaj stan i raport z zasobami w regionie. Z odnowioną sesją i tymi samymi zmiennymi ponów samo sprzątanie

```sh
DEV_CONFIRM="cleanup/$DEV_ACCOUNT_ID/$DEV_REGION/$DEV_STACK_ID" make cleanup-aws
```

Niezależnie od CI sprawdź stos po upływie `ExpiresAt` (2 h od startu), jeśli nie ma potwierdzenia. Porównaj tagi `Project=aws-iot-sentinel`, `Environment=dev`, `StackId` i klucz stanu. Uwzględnij zasoby bez tagów i przerwane operacje. Zasób widoczny poza stanem wymaga ustalenia własności i naprawienia stanu przed usunięciem. Nigdy nie usuwaj po samym prefiksie. Retencja logów 1 dzień i wygaszanie obiektów S3 po 2 dniach są zabezpieczeniami awaryjnymi. Znacznik i retencja nie zastępują destroy.

**Odbiór fazy 3** wymaga dwóch udanych cykli z tym samym StackId i odrębnymi raportami, bez ręcznego opróżniania zasobów. Przed drugim przebiegiem potwierdź wynik pierwszego i budżet kolejnego.
