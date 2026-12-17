#!/usr/bin/env bash
# Copy exactly the partitions referenced by the committed Clean manifest.
set -euo pipefail
container=$1
dir=$2
flat=$(mktemp -d)
trap 'rm -rf "$flat"' EXIT
jq -er '.partitions[] | [.event_date,.key,.sha256] | @tsv' "$dir/control/nyc/v01/clean.json" > "$flat/list"
mkdir "$flat/positions"
while read -r date key digest; do
  [[ $date =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && $key == clean/positions/v1/* && $key != *..* ]]
  [[ $(shasum -a 256 "$dir/$key" | cut -d' ' -f1) == "$digest" ]]
  cp "$dir/$key" "$flat/positions/$date.parquet"
done < "$flat/list"
test -s "$dir/features/manifest.json"
docker cp "$flat/positions" "$container:/tmp/positions"
docker cp "$dir/features" "$container:/tmp/features"
docker exec -u 0 "$container" chmod -R a+rX /tmp/positions /tmp/features
