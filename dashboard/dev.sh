#!/usr/bin/env bash
set -eu
bin/dashboard-api -synthetic &
api=$!
trap 'kill "$api" 2>/dev/null || true' EXIT
# Fail closed if the API port is occupied or the release cannot be verified.
for attempt in {1..600}; do
  kill -0 "$api" || exit 1
  if curl -fs http://127.0.0.1:8080/api/v1/workspace -o /dev/null; then
    kill -0 "$api" || exit 1
    npm --prefix dashboard run dev
    exit 0
  fi
  sleep 0.1
done
echo 'Dashboard API unavailable. Check out/active and port 8080.' >&2
exit 1
