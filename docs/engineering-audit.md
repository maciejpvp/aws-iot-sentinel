# Sentinel engineering audit · 18 December 2026

The review followed synthetic observations from Raw through Clean, mobility, Trino, publication, the REST API and React. It also covered the dev Terraform plans. The [metric and compatibility notes](publication.md#interpretacja) define the revised REST semantics.

| Verified cause | Change and rationale |
|---|---|
| A bin existed whenever any phone reported. A missing selected phone could therefore contribute a zero. Partial records entered percentage denominators. | Preserve coverage separately. Use classified entity-hours for displacement shares and matched hours for comparisons. Score only hours with classification. This is conditional on coverage and may bias sparse groups. |
| Endpoint separation was labelled as movement. A return trip can have zero displacement. | Label net displacement and whole overlapping trips separately. Trip length sums sampled segments within the existing gap limit. GPS error and gaps still limit interpretation. |
| The first eligible device determined an owner's class, and filtered spatial groups retained the original vector. | Count each eligible owner once with any qualifying device, independently of order. Rebuild filtered vectors from the selected decimetre tracks. Keep device counts for ordinary views. |
| POIs and region centres used constant degree scales against projected Clean coordinates. | Reuse the Clean projection and grid size for analysis. Regions remain approximate. Display geometry still uses local scale factors. |
| P10 was one position high at multiples of ten. Raw sums risked cancellation in Pearson correlation. Fold matching depended on observed rows or an implicit offset. | Use nearest ranks, centred online covariance, pair counts and calendar-based DST matching in Go and SQL. Show upper ranks as exploratory. No adjusted significance or calibrated confidence is claimed. |
| Invalid URL parameters could be dropped. A small residual could be inferred from published totals. | Reject ambiguous filters, suppress small residuals and retain fixed pre-filter suppression in aggregate mode. No-store covers authentication failures. A threshold alone cannot guarantee protection across arbitrary overlapping queries or releases. Synthetic detail access remains explicitly separate. |
| Retry validation accepted malformed partition hashes. A measurement could postdate delivery. The worker could not read the optional manifest-bound registry. | Validate chronology and committed metadata before reuse. Grant GetObject for the registry key, with a plan assertion against Raw writes. Existing checksums, conditional writes and dev retention remain in place. |
| An hour change could display old tracks, and playback repeatedly rebuilt an unchanged chart. | Key tracks by slot, abort stale fetches, limit lookahead, and memoize the chart. The application still retains the simulation history in memory. |

## Local measurements

The same Go benchmark ran three times per binary on darwin/arm64. It used 35 days × 24 hours × 100 one-device groups with the last week selected. The timer excludes fixture creation, HTTP, JSON, GPS loading and rendering. CPU profiling attributed 12.1% cumulative sample time to region lookup. Allocation profiling identified repeated group copies. The revised query caches cell assignments per request and reuses immutable groups.

| Median per analysis | Before | After |
|---|---:|---:|
| Time | 42.39 ms | 24.73 ms |
| Allocated bytes | 49,188,643 | 23,442,442 |
| Allocations | 223,694 | 129,649 |

Reproduce with `go test ./internal/population -run '^$' -bench AnalyzeWeek -benchmem -count=3`. These measurements do not establish peak memory, end-to-end latency or production capacity.

## Verification and limits

- Go tests, vet, race detection, S3 emulator, cleanup guards, Terraform validation and 15 mock plans passed. A three-second distribution fuzz run completed 75,833 executions.
- Isolated 30-day replay verified 8,949,060 synthetic records across 31 UTC partitions through publication. Trino checked the known median, baseline and exclusion of a future-only cell. Cross-view counts agreed for 1, 24, 168 and 720 hours. The full range had 552 forecast cases after warm-up.
- All 13 dashboard tests and the production build passed. Headless Brave rendered the overview at 1440 × 960 and 390 × 844 and switched 168 slots to 24. Other interactions were not exhaustively exercised.
- No AWS deployment, real IAM enforcement, Athena parity, Batch capacity, cloud cost or teardown verification. The optional 90-day acceptance run and a full independent forecast holdout were not performed. The local integration run left the active release unchanged. Restart the API with the updated dashboard and regenerate SQL outputs for the revised calendar logic.
