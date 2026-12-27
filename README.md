# Sentinel

**A mobility analytics dashboard built with Go, SQL, React and TypeScript.** Sentinel turns noisy GPS readings into visits, trips and hourly movement patterns. Start with a spike on the Manhattan map, compare groups of phones, then inspect the individual readings behind a trip.

How much of a journey can you reconstruct when readings arrive late, repeat or disappear? Sentinel keeps track of both when a phone recorded a position and when the system received it. That makes it possible to replay a day using only the evidence available when the report closed.

[Run locally](#getting-started) · [Screenshots](#screenshots) · [Architecture](#system-architecture) · [Laytrace report](docs/laytrace/laytrace-compact.html) · [Engineering decisions](#engineering-decisions)

![Sentinel population dashboard with a Manhattan map, neighborhood rankings and a week of observed and forecast movement](docs/screenshots/overview.png)

The local demo processes **8,949,060 GPS readings from 100 simulated phones over 30 days**. The map uses [OpenStreetMap data](testdata/nyc/README.md). All people and journeys are fictional.

The pipeline and dashboard run locally without AWS credentials. Terraform defines an AWS dev environment, with [end-to-end cloud verification still open](docs/roadmap.md).

## Screenshots

The screenshots show the running local demo with the Polish interface translated into English in the browser. Select any image for the full-resolution view.

| Compare groups | Explore recurring stops |
| --- | --- |
| [![Two weekly heatmaps comparing movement rates for device groups over matching hours](docs/screenshots/compare.png)](docs/screenshots/compare.png) | [![A phone’s most frequent stops, dwell times and visit patterns by weekday and hour](docs/screenshots/places.png)](docs/screenshots/places.png) |
| **Follow a trip** | **Inspect a reading** |
| [![A single simulated trip from Sixth Avenue to Seventh Avenue with start and end markers](docs/screenshots/trip.png)](docs/screenshots/trip.png) | [![GPS sample inspector showing accuracy circles, measurement time and when the sample became available](docs/screenshots/gps.png)](docs/screenshots/gps.png) |

## Key features

- **Replay movement.** Scrub through a week, filter by neighborhood and compare the hourly map with the busiest routes between areas. A phone can travel a long way and return to its starting point, so the dashboard distinguishes net displacement from trip distance.
- **Compare groups.** Build filters, line up two weekly heatmaps and inspect the underlying counts. Each rate uses classified phone-hours, so gaps in observation stay visible.
- **Trace a journey.** Open a profile, find a repeated route and step through its GPS samples. Accuracy circles show how precisely each position was measured.
- **Check a forecast.** Compare the observed number of moving phones with the mean for the same local hour over the previous 28 days. The [calculation](internal/population/view.go) requires at least seven usable observations. The shaded range shows historical percentiles.

## System architecture

Sentinel separates batch computation from interactive queries. The batch pipeline publishes a **release**, a verified set of files for one analysis run. The Go API reads that release, so dragging the timeline doesn't start a SQL query.

### AWS infrastructure

[**Explore the full architecture in Laytrace**](docs/laytrace/laytrace-compact.html) · On GitHub, download the raw HTML file and open it locally. The report works offline. Select **Infrastructure** and expand a module to inspect its resources, or switch to **Flow** to follow service connections.

![Laytrace infrastructure view of the full Sentinel dev stack, including ingestion, storage, compute, workflow, API, authentication, hosting and monitoring](docs/laytrace/infrastructure.png)

The [integrated Terraform test](infra/envs/dev/full-tests/stack.tftest.hcl) enables MQTT ingestion, scheduled processing and the web application together. The simulation includes **142 planned resources and three AWS-managed CloudFront policies**. The report combines the mock plan with references from the Terraform source using Laytrace revision `c09842a`.

### Service connections

The dashboard and batch jobs share an S3 data bucket. The web application has a separate bucket for static assets. Green arrows show events or invocations, purple lines show configuration references and dashed amber lines indicate deployment dependencies.

![Laytrace Flow view of CloudFront, the API, Step Functions and IoT ingestion connected to their AWS services](docs/laytrace/flow.png)

#### 1. Collect readings

An IoT Core rule forwards GPS messages from `phones/{phone_id}/positions` to Firehose. Firehose buffers the messages and delivers newline-delimited JSON to S3. The local demo starts with synthetic files at this same boundary.

![Laytrace shows the IoT topic rule invoking Firehose and the delivery stream targeting the data bucket](docs/laytrace/ingestion.png)

#### 2. Run the analysis and publish a release

The [scheduler](infra/modules/workflow/) starts Step Functions every 15 minutes in this configuration. A preparation Lambda freezes the input list. Step Functions runs the Go worker on AWS Batch, waits for Athena queries and starts the export job. A second Lambda activates the verified release.

| Workflow and publication | Compute and storage |
| --- | --- |
| [![Laytrace shows the state machine, Batch job definition and queue, and preparation and activation functions](docs/laytrace/workflow.png)](docs/laytrace/workflow.png) | [![Laytrace shows Batch dependencies on ECR, Glue and S3, plus the Athena results bucket](docs/laytrace/lake.png)](docs/laytrace/lake.png) |

#### Data flow and storage

1. **Capture the input.** Each [position](contracts/v1/position.go) carries a phone ID, measurement time, latitude, longitude and accuracy. An input manifest records the objects in the run, their checksums and when they became available.
2. **Resolve duplicates.** The [Clean worker](internal/jobs/partition.go) sorts by phone, measurement time and availability. Identical readings keep the earliest delivery. Conflicting values for the same phone and timestamp go to quarantine and block publication.
3. **Reconstruct journeys.** The [mobility package](internal/mobility/) processes readings in order, groups stops into places for each phone, identifies trips and detects periods when phones were near each other. Proximity alone cannot establish a relationship.
4. **Aggregate and predict.** [SQL queries](analytics/sql/) select representative readings per minute, summarize activity and rank likely destinations. The [publisher](internal/release/publish.go) combines those results with Go features and hourly population summaries.
5. **Serve the release.** Aggregate exports omit individual histories. Only trusted synthetic inputs qualify for the detailed export with profiles, GPS evidence and trips.

The [table contracts](contracts/v1/tables.json) specify keys, units, nullability and partitions. Raw storage follows ingestion dates. Clean positions use **Zstandard-compressed Parquet** partitioned by run, release and UTC measurement date. This keeps late deliveries with the observations they describe.

#### 3. Serve the dashboard

CloudFront serves the dashboard from a private S3 bucket and forwards API requests to API Gateway. The gateway checks Cognito tokens before invoking Lambda.

![Laytrace graph showing CloudFront origins, the Cognito token issuer and API Gateway routes to Lambda](docs/laytrace/frontend.png)

The [HTTP contract](contracts/v1/endpoints.json) defines all nine routes, their access scopes and the data each handler can read. The [local server](cmd/dashboard-api/) and [Lambda entry point](cmd/lambda/) share the [Go dashboard package](internal/dashboard/).

| Request | Purpose |
| --- | --- |
| `GET /api/v1/workspace` | Load the time range, regions and available device catalog |
| `GET /api/v1/population` | Filter activity by time, region and movement |
| `POST /api/v1/groups` | Evaluate structured group conditions over a time window |
| `GET /api/v1/tracks/{hour}` | Fetch one hour of tracks in the trusted simulation |

[React Router](dashboard/src/routes.ts) gives profiles, trips and analysis tabs shareable URLs. The [map](dashboard/src/views/MapView.tsx) draws streets and data on separate canvases so playback can update positions without redrawing the street network.

### Technology stack

| Layer | Local implementation | AWS dev configuration |
| --- | --- | --- |
| Ingestion and storage | Go fixture generator and local files | IoT Core, Firehose, S3 and Glue Data Catalog |
| Batch processing | Go worker and Trino in Docker | Step Functions Standard, AWS Batch on Fargate and Athena |
| API | Go HTTP server on loopback | API Gateway, Lambda and Cognito |
| Dashboard | React, TypeScript, React Router, Tailwind CSS and Canvas via Vite | Static build in private S3 behind CloudFront |

## Engineering decisions

### Keep replay and cloud analytics consistent

The [worker](cmd/worker/) uses file and S3 adapters around the same Go jobs. Local Trino and AWS Athena share the same SELECT statements. This keeps the rules in one place while leaving engine compatibility as an explicit AWS test.

### Make publication safe to retry

Each attempt writes to its own location. The [local replay](tests/local/run.sh) verifies the release before atomically replacing `out/active`. The [S3 adapter](internal/adapters/active.go) uses a conditional write against the previous pointer's ETag. If another attempt has already changed it, a stale writer cannot silently replace the newer result.

### Bound the sort and account for what still grows

The [worker](internal/jobs/spool.go) spills batches of 65,536 readings to temporary files by UTC day and phone hash. It sorts one fragment at a time, trading disk I/O for a smaller in-memory sort. The largest fragment still matters. Detailed history occupies memory, and the number of possible phone pairs grows quadratically.

### Deployment and observability

[Terraform](infra/envs/dev/) defines the dev stack. [Step Functions](infra/modules/workflow/states.tf) waits for Batch jobs and Athena queries through native integrations. [Structured Go logs](internal/observability/logger.go) record run, release and attempt IDs, durations, counts and error codes without logging coordinates. The [CloudWatch module](infra/modules/observability/) defines dashboards and alarms for failures, timeouts and delivery delays.

<details>
<summary>Inspect the four CloudWatch alarms and their SNS topic in Laytrace</summary>

The integrated plan routes alerts for IoT rule failures, delayed Firehose delivery, failed workflows and workflow timeouts to one SNS topic.

![Laytrace shows four CloudWatch metric alarms referencing the same SNS topic](docs/laytrace/monitoring.png)

</details>

Live MQTT delivery, IAM isolation, Athena parity, sign-in, alarm delivery and teardown still require an isolated AWS dev run.

## Technical challenges

| Problem | How Sentinel handles it |
| --- | --- |
| A stop spans midnight | The [integration test](tests/integration/visits_test.go) follows one visit from 21:00 to 07:00 and checks that its identity survives the day boundary. |
| A reading arrives after a report closes | [Daily replay](internal/mobility/day.go) checks both measurement and availability time. The cutoff is the first instant at or after 02:00 the following day in New York, including daylight saving transitions. |
| Missing GPS looks like time apart | [Coverage SQL](analytics/sql/coverage.sql) packs observed minutes into a 60-bit mask per phone and UTC hour. [Pair analysis](analytics/sql/pair_day.sql) intersects masks to count only minutes observed for both phones. |
| Future trips leak into earlier forecasts | [Destination ranking](analytics/sql/next_place.sql) uses only trips whose outcomes were known at decision time. The [replay check](cmd/replay/sql.go) removes the final day and compares earlier predictions in both directions. |

## What I learned

- **Model time explicitly.** Measurement time determines where a reading belongs. Availability time determines which decisions it can inform.
- **Design the API around the interaction.** A group comparison needs counts and denominators. A trip inspector needs individual samples and their accuracy. Separate responses let each view request the detail it needs.
- **Test the boundaries between systems.** Replaying identical input in a different order, interrupting publication and withholding future data test properties that a successful dashboard render alone cannot establish.

## Getting started

Run from the repository root on macOS or Linux. Install **Go 1.27.3** (the [Makefile](Makefile) checks the exact version), **Node.js 22.13+** with npm, Make, Bash, `jq`, `curl` and `shasum`. Start Docker with Linux containers and about 4 GiB of memory. Allow several GiB of free disk space for Trino, Parquet and temporary files.

```sh
make dashboard
```

On a fresh checkout this installs frontend dependencies, generates synthetic GPS data, runs the Go jobs and Trino queries, verifies the release and starts both servers. The first run needs network access for dependencies and the Trino image. Later starts reuse `out/active`.

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Vite proxies API requests to port `8080`. Press **Ctrl+K** or **⌘K**, search for `p017` and open the trips tab, second from the left. Select **GPS** beside a trip to inspect its readings. Stop both servers with **Ctrl+C**.

### Verification

| Command | What it checks |
| --- | --- |
| `make replay` | Small Go-only example. Four raw rows produce three clean readings and one duplicate. |
| `make test` | Go formatting, module consistency, vet, unit and integration tests |
| `make test-dashboard` | Frontend tests, TypeScript checks and production build |
| `make test-local` | Rebuilds the full demo with Trino and switches the active release after verification. Restart the dashboard to load it. |

If startup reports `unrecognized synthetic input`, the active release doesn't match a trusted fixture. Run `make test-local` to switch to the default demo, or follow the [simulator guide](docs/population.md) to use the checksum from your own generator run.

The [test plan](docs/testing.md) and [AWS deployment guide](docs/dev.md) cover additional checks. These guides are in Polish.

*Infrastructure diagrams and cost estimates generated with [Laytrace](https://github.com/maciejpvp/Laytrace).*
