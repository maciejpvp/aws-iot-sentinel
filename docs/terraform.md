# Terraform · granice modułów i testy bez wdrożenia

[Architektura](architecture.md) · [Implementacja](engineering.md) · [Testy](testing.md)

Terraform jest jedynym źródłem definicji infrastruktury AWS. Jeden zestaw modułów składa się w środowiska sandbox i prod. Różnice obejmują wartości wejściowe, uprawnienia, retencję i limity. Lokalne pliki testowe nie wymagają tworzenia osobnego stosu Terraform.

## Moduły według odpowiedzialności

| Planowana ścieżka w infra/modules | Zasoby i wejścia | Wyjścia i sprawdzenia planu |
|---|---|---|
| lake | S3, prefiksy, retencja, szyfrowanie, katalog Glue, workgroup Athena | Lokalizacje i nazwy tabel, event_date w Clean, blokada publicznego dostępu, odrębne wyniki zapytań i truth |
| compute | ECR, środowisko i kolejka Batch Fargate, definicja zadania, logi, istniejące podsieci i grupy bezpieczeństwa | ARN kolejki i definicji, obraz po digest, rozdzielone role wykonawcza i zadania, limity CPU, pamięci i czasu |
| workflow | Step Functions Standard, role wywołań, integracje Athena i Batch, alarmy | ARN maszyny, powiązania z właściwą kolejką, obsługa błędów i zakończenie bez publikacji po awarii |
| ingestion | Reguła IoT Core, uprawnienia urządzeń, Firehose, prefiks Raw i miejsce błędów | Temat, separator LF tylko w regule, bufor, brak konwersji, ograniczenie celu do Raw |

Zaczynamy od najmniejszego stosu umożliwiającego odczyt danych Clean. Przy pierwszym wdrożeniu zakładamy repozytorium ECR przed rejestracją zadania, publikujemy obraz i podajemy jego digest jako wejście definicji zadania. Można wykorzystać istniejące repozytorium organizacji. Moduł wejścia MQTT można dołączyć po teście z gotowego jeziora. Nie tworzymy modułu dla każdej pojedynczej roli ani dla każdego bucketu. Konfiguracja urządzeń nie umieszcza prywatnych kluczy w stanie Terraform.

## Reguły projektowania

- Root w `infra/envs/sandbox` lub `infra/envs/prod` konfiguruje provider, backend i połączenia modułów. Konta, role i klucze stanu są rozdzielone. Backend z szyfrowaniem i blokadą stanu przygotować osobno przed pierwszym prawdziwym planem.
- Przypiąć Terraform z obsługą mock_provider, co najmniej 1.7, określić ograniczenia dostawców i wersje modułów zewnętrznych. Commitować pliki .terraform.lock.hcl dla rootów. Nie przechowywać w repozytorium stanu, planów z danymi środowiska ani poświadczeń.
- Moduły przyjmują jawne identyfikatory, nazwy, limity i prefiksy. Dane środowiskowe, np. identyfikatory podsieci, rozstrzyga root. Unikać odczytów aktywnego konta w środku modułu, kiedy wynik można przekazać jako wejście.
- Walidować typy, wartości dodatnie, zakresy, rozłączne prefiksy i dozwolone środowiska. Definicje Glue i schematy testów mają korzystać z tej samej wersjonowanej specyfikacji kolumn. Terraform nie powiela SQL ani logiki walidacji pomiarów.
- Środowisko testowe musi mieć jawny koszt maksymalnego przebiegu, limity współbieżności, politykę wygaszania i ścieżkę sprzątania. Domyślny pipeline PR nie ma uprawnień do wdrożenia. Workflow AWS używa krótkotrwałej roli, w CI preferujemy federację OIDC.

## Kontrole bez tworzenia zasobów

Kolejność dla przyszłego celu `make test-infra` po utworzeniu modułów.

1. `terraform fmt -check -recursive` dla infra.
2. Dla każdego roota i testowanego modułu wykonaj `terraform init -backend=false -input=false`, następnie [terraform validate](https://developer.hashicorp.com/terraform/cli/commands/validate). Inicjalizacja może pobierać moduły i dostawców, lecz nie wymaga skonfigurowania zdalnego stanu.
3. W dedykowanych zestawach modułów i ich połączeń wykonaj `terraform test` wyłącznie z [mock_provider](https://developer.hashicorp.com/terraform/language/tests/mocking) dla wszystkich użytych konfiguracji AWS i jawnym `command = plan` w każdym bloku run. Podstaw deterministyczne ARN i odczyty źródeł danych. Zestaw lokalny nie może zawierać operacji apply, rzeczywistych klientów ani odczytów aktywnego backendu.
4. Asercje pozytywne sprawdzają zasoby, wynikowe polityki i przepływ wyjść. Negatywne obejmują kolizję prefiksów, błędne limity i brak wymaganego obrazu. Osobno sprawdzić, że minimalny stos działa bez modułu ingestion.
5. W sandboxie wykonać plan z prawdziwym dostawcą, zweryfikować zmiany i zastosować ten sam zatwierdzony plan. Zwykły plan z AWS może wymagać poświadczeń i odczytów API. Walidacja ani atrapy nie potwierdzają efektywnych polityk IAM, istniejącej sieci, limitów usług czy zgodności uruchomionego zadania.

Wdrożenie i testy integracyjne AWS mają osobne polecenie i workflow. Wyłączenie odświeżania stanu nie jest gwarancją pracy offline.
