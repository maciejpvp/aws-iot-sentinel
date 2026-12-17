#!/usr/bin/env bash
set -euo pipefail
dir=$1
image=trinodb/trino:477@sha256:ada485e4bffb90f859b401dc04c393d147b5840846ef66b27110662eb2675854
container=$(docker create --memory=2800m -p 127.0.0.1::8080 -e JAVA_TOOL_OPTIONS="-XX:ActiveProcessorCount=3 -Xmx1700m" "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
trap 'exit 1' INT TERM
docker cp tests/local/dev.properties "$container":/etc/trino/catalog/dev.properties
docker start "$container" >/dev/null
export TRINO_URL
TRINO_URL="http://$(docker port "$container" 8080/tcp)"
bash tests/local/load.sh "$container" "$dir"
for i in {1..90}; do
  if curl --noproxy '*' -fs --max-time 2 "$TRINO_URL/v1/info" | jq -e '.starting==false' >/dev/null; then
    go run ./cmd/replay sql "$dir"
    exit
  fi
  sleep 1
done
echo "Trino readiness timeout" >&2
exit 1
