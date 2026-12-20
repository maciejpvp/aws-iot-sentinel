# AWS IoT Sentinel

Explore how people move through New York City. Pick an hour, follow a trip across neighborhoods, or compare weekday and weekend activity on an interactive map.

| Demo area | Sample history | Data source | AWS environment |
|---|---|---|---|
| New York City | 30 days · 100 phones | Simulated GPS readings on OpenStreetMap | Planned setup · verification pending |

## From GPS readings to the map

```mermaid
flowchart LR
    A["Simulated trips"] --> C["GPS history in S3"]
    B["Device messages"] -->|IoT Core and Firehose| C
    C --> D["Identify stops and trips"]
    D --> E["Calculate trends and forecasts"]
    E --> F["Interactive map"]
```

The demo starts with a recorded set of simulated trips. The AWS design also supports messages from devices. Both paths use the same analysis.

## Explore the Laytrace report

**[Interactive Laytrace report](docs/laytrace/laytrace-compact.html)** · [GPS collection](#1-collect-gps-readings) · [Analysis](#2-turn-readings-into-trips) · [Dashboard](#3-explore-the-map) · [Costs](#4-estimated-monthly-cost)

On GitHub, choose **Download raw file** and open the HTML file in a browser. It works offline.

The screenshots show a **Terraform simulation**. Green arrows show events or calls. Purple lines show how services are configured to work together.

| Region | Resources to create | Unchanged resources | Connections |
|---|---:|---:|---:|
| Frankfurt (`eu-central-1`) | 525 | 3 | 575 |

### 1. Collect GPS readings

![An AWS IoT Core rule sends GPS readings to Amazon Data Firehose, which delivers them to an Amazon S3 bucket.](docs/laytrace/ingestion.png)

| Service | What it does |
|---|---|
| AWS IoT Core | Receives each phone’s location and the time of the reading. |
| Amazon Data Firehose | Groups incoming readings into files and delivers them to storage. |
| Amazon S3 | Keeps the history so the same period can be analyzed again. |

### 2. Turn readings into trips

![Laytrace shows Step Functions coordinating the Batch job queue and the Lambda functions that prepare and activate a dataset.](docs/laytrace/workflow.png)

| Step | What happens | What you see |
|---|---|---|
| Prepare | Step Functions and Lambda select the readings for a run. | A defined time range for the analysis. |
| Reconstruct | AWS Batch removes duplicates and groups readings into stops and trips. | Where a phone stopped and how it moved between places. |
| Summarize | Athena compares activity across hours and days. | Busy periods, recurring journeys and forecasts. |
| Publish | The system checks the results before Lambda makes them available. | A complete set of results for the map and charts. |

### 3. Explore the map

![Laytrace shows CloudFront serving the dashboard from S3 and routing data requests through API Gateway, with Cognito for sign-in and eight Lambda functions.](docs/laytrace/frontend.png)

CloudFront delivers the map application. Cognito handles sign-in. When you select a place or time, API Gateway routes the request to a Lambda function that retrieves the published results.

| Question | Dashboard view | What to look for |
|---|---|---|
| Where do people travel in the morning? | Flows · **Przepływy** | Select a morning hour. The brighter end of each line marks the destination. Compare it with the evening. |
| Where did a phone stop? | Profiles · **Profile osób** | Open a trip. Solid dots are GPS readings. Hollow dots are estimated positions between readings. |
| Do park visits last longer on weekends? | Groups · **Grupy** | Compare time spent near parks on weekdays and weekends. |
| How busy might the next hour be? | Forecasts · **Prognozy** | Compare expected movement with the range observed at that hour on previous days. |

**Reading the numbers** — The map counts phones. One person can have several devices. A line between neighborhoods connects the start and end of an hour. Open **Trasa** to inspect the recorded route.

### 4. Estimated monthly cost

| Laytrace scenario | Monthly users | Partial monthly estimate |
|---|---:|---:|
| December 19, 2026 · Frankfurt | 1,000 | **$26.76 USD** |

The estimate excludes services such as AWS Batch, Athena and CloudFront. A dash means the report has no estimate for that item. The full monthly cost remains unknown.

![Laytrace cost breakdown for 1,000 monthly users. S3 accounts for $23.47, Lambda for $3.23 and API Gateway for $0.07.](docs/laytrace/costs.png)

---

*Infrastructure diagrams and cost estimates generated with [Laytrace](https://github.com/maciejpvp/Laytrace).*
