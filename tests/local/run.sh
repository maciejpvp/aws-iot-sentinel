#!/usr/bin/env bash
# Each run has private, disposable inputs and its own immutable release.
set -euo pipefail
umask 077
mkdir -p out/releases
mkdir out/.replay-lock || { echo 'Another replay is active. Check out/.replay-lock.' >&2; exit 1; }
scratch=$(mktemp -d out/replay.XXXXXXXX)
trap 'rm -rf "$scratch"; rmdir out/.replay-lock' EXIT
trap 'exit 1' INT TERM
go run ./cmd/replay prepare "$scratch"
go run ./cmd/replay features "$scratch"
bash tests/local/sql.sh "$scratch"
go run ./cmd/replay publish "$scratch"
go run ./cmd/replay verify "$scratch/published/nyc/v01"
release="releases/$(basename "$scratch")"
mv "$scratch/published/nyc/v01" "out/$release"
printf '%s\n' "$release" > "$scratch/active"
mv -f "$scratch/active" out/active
echo "Verified release at out/$release"
