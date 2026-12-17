#!/bin/sh
set -eu
image=$(docker build -q tests/emulator)
dir=$(mktemp -d)
container=
cleanup() {
  rm -rf "$dir"
  if [ -n "$container" ]; then docker rm -f "$container" >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
container=$(docker run --rm -d --memory=2g -p 127.0.0.1::9297 "$image")
endpoint="https://$(docker port "$container" 9297/tcp)"
case "$endpoint" in https://127.0.0.1:*) ;; *) exit 1 ;; esac

for i in $(seq 1 30); do
  if docker cp "$container:/home/emulator/.aws/emulator/9297/ca.pem" "$dir/ca.pem" 2>/dev/null &&
     curl --noproxy '*' -fs --max-time 2 --cacert "$dir/ca.pem" "$endpoint/__admin/health" >/dev/null; then
    docker cp "$container:/home/emulator/.aws/emulator/9297/emulator_credentials" "$dir/credentials"
    SENTINEL_ENDPOINT="$endpoint" SENTINEL_EMULATOR_DIR="$dir" \
      go test -tags emulator -count=1 -run '^TestEmulator$' ./tests/integration
    exit 0
  fi
  sleep 1
done
echo "AWS Emulator readiness timeout" >&2
exit 1
