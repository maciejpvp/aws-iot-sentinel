#!/usr/bin/env bash
# Only the default regression fixture is disposable. Keep a supplied lake intact.
set -euo pipefail
umask 077
mkdir -p out/releases
mkdir out/.replay-lock || { echo 'Another replay is active. Check out/.replay-lock.' >&2; exit 1; }
scratch=$(mktemp -d out/replay.XXXXXXXX)
trap 'rm -rf "$scratch"; rmdir out/.replay-lock' EXIT
trap 'exit 1' INT TERM
lake=${1:-$scratch}
if [[ $# == 0 ]]; then
  go run ./cmd/replay prepare "$lake"
else
  test -f "$lake/control/nyc/clean-job.json"
  go run ./cmd/replay clean "$lake"
fi
go run ./cmd/replay features "$lake"
bash tests/local/sql.sh "$lake"
go run ./cmd/replay publish "$lake"
go run ./cmd/replay verify "$lake/published/nyc/v01"
jq -e '.schema_version == 3' "$lake/published/nyc/v01/manifest.json" >/dev/null || {
  echo "Synthetic input is not pinned. Keeping the current release." >&2
  exit 1
}
release="releases/$(basename "$scratch")"
mv "$lake/published/nyc/v01" "out/$release"
printf '%s\n' "$release" > "$scratch/active"
mv -f "$scratch/active" out/active
echo "Verified release at out/$release"
