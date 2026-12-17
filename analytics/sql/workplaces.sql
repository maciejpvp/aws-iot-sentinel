WITH shifts AS (
 SELECT d.phone_id,d.destination AS place_id,d.local_date,d.next_dwell_ms,d.origin=c.place_id AS from_home,
        c.eligible_days,hour(from_unixtime(d.end_ms/1000,'America/New_York')) AS arrival_hour
 FROM departures d JOIN claims c ON d.phone_id=c.phone_id AND c.ordinal=1 AND c.status='stable'
 JOIN votes v ON v.phone_id=d.phone_id AND v.local_date=d.local_date AND v.place_id=d.destination
 WHERE d.destination<>c.place_id AND d.next_dwell_ms IS NOT NULL
), regularity AS (
 SELECT *, approx_percentile(arrival_hour,0.5) OVER (PARTITION BY phone_id,place_id) AS typical FROM shifts
), scores AS (
 SELECT phone_id,place_id,eligible_days,count(DISTINCT local_date) AS support_days,
   (count(DISTINCT IF(next_dwell_ms BETWEEN 14400000 AND 43200000,local_date,NULL))+
    count(DISTINCT IF(abs(arrival_hour-typical) IN (0,1,23),local_date,NULL))+
    count(DISTINCT IF(from_home,local_date,NULL)))/CAST(3*eligible_days AS double) AS score
 FROM regularity GROUP BY phone_id,place_id,eligible_days
), ranked AS (
 SELECT *,row_number() OVER (PARTITION BY phone_id ORDER BY score DESC,place_id) AS ordinal,
 lead(score) OVER (PARTITION BY phone_id ORDER BY score DESC,place_id) AS runner_up_score
 FROM scores
)
SELECT *,IF(score>=0.6 AND score-coalesce(runner_up_score,0)>=0.15,'stable','ambiguous') AS status
FROM ranked WHERE ordinal=1
