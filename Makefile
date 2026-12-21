export CHECKPOINT_DISABLE := 1
export GOTOOLCHAIN := local
export AWS_EC2_METADATA_DISABLED := true

TF := terraform -chdir=infra/envs/dev

.PHONY: test bootstrap check-go check-terraform test-infra test-race

test: check-go
	@files=$$(gofmt -l .) && { test -z "$$files" || { echo "$$files"; exit 1; }; }
	go mod tidy -diff
	go vet ./...
	go test ./...

bootstrap: check-go check-terraform
	go mod download
	go mod tidy -diff
	$(TF) init -backend=false -input=false -lockfile=readonly

check-go:
	@version=$$(awk '/^go / {print $$2}' go.mod); \
	test "$$(go env GOVERSION)" = "go$$version" || { echo "Expected Go $$version"; exit 1; }

check-terraform:
	@version=$$(cat .terraform-version); \
	test "$$(terraform version | head -n 1)" = "Terraform v$$version" || { echo "Expected Terraform $$version"; exit 1; }

test-infra: check-terraform
	terraform fmt -check -recursive infra
	$(TF) validate
	$(TF) test

test-race: check-go
	go test -race ./...

.PHONY: replay test-emulator

JOB ?= control/r01/duplicate-job.json

replay: check-go
	@go run ./cmd/worker -job "$(JOB)" -input testdata

test-emulator: check-go
	sh tests/emulator/run.sh

.PHONY: test-aws cleanup-aws test-aws-e2e test-aws-e2e-mqtt

test-aws-e2e test-aws-e2e-mqtt: export PATH := $(CURDIR)/bin/toolchain:$(PATH)
test-aws-e2e test-aws-e2e-mqtt: check-go check-terraform
	bash tests/aws/dev.sh $(@:test-aws-%=%)

test-aws: check-go check-terraform
	bash tests/aws/dev.sh cycle

cleanup-aws: export PATH := $(CURDIR)/bin/toolchain:$(PATH)
cleanup-aws: check-terraform
	bash tests/aws/dev.sh cleanup

.PHONY: test-local

test-local: check-go
	bash tests/local/run.sh

.PHONY: dashboard test-dashboard

dashboard/node_modules/.package-lock.json: dashboard/package.json dashboard/package-lock.json
	npm --prefix dashboard ci --ignore-scripts --no-audit --no-fund

test-dashboard: dashboard/node_modules/.package-lock.json
	npm --prefix dashboard test
	npm --prefix dashboard run build

dashboard: check-go dashboard/node_modules/.package-lock.json
	@test -f out/active || $(MAKE) test-local
	go build -o bin/dashboard-api ./cmd/dashboard-api
	bash dashboard/dev.sh

.PHONY: lambda
lambda: check-go
	mkdir -p bin
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -mod=readonly -tags lambda.norpc -trimpath -o bin/bootstrap ./cmd/lambda
	zip -j -q bin/lambda.zip bin/bootstrap testdata/nyc/poi.json
