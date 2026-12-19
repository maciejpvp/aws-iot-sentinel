FROM --platform=$BUILDPLATFORM golang:1.27.3-bookworm@sha256:dc0963f32053e4bc451d24d87e3892d42d01021b61f093e98eb95c0352bb84b0 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY cmd/worker ./cmd/worker
COPY analytics ./analytics
COPY configs ./configs
COPY contracts ./contracts
COPY internal ./internal
ARG TARGETARCH
RUN mkdir /scratch && CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -mod=readonly -trimpath -o /worker ./cmd/worker

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /worker /worker
COPY testdata/nyc/district.geojson /district.geojson
COPY --from=build --chown=65532:65532 /scratch/ /tmp/
USER 65532:65532
ENTRYPOINT ["/worker"]
