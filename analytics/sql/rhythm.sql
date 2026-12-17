WITH daily AS (
 SELECT d.phone_id,d.local_date,day_of_week(d.local_date)>5 AS weekend,min(d.start_ms) AS exit_ms
 FROM departures d JOIN claims c ON d.phone_id=c.phone_id AND d.origin=c.place_id
 WHERE c.ordinal=1 AND c.status='stable' AND d.decision_ms IS NOT NULL AND prior_dwell_ms>=21600000
 GROUP BY d.phone_id,d.local_date
), shifts AS (
 SELECT phone_id,weekend, (hour(ts)*60+minute(ts)+1200)%1440 AS minutes_from_anchor
 FROM (SELECT *,from_unixtime(exit_ms/1000,'America/New_York') AS ts FROM daily)
)
SELECT phone_id,weekend,240 AS anchor_min,count(*) AS sample_days,
 approx_percentile(minutes_from_anchor,0.1) AS p10_min,
 approx_percentile(minutes_from_anchor,0.5) AS p50_min,
 approx_percentile(minutes_from_anchor,0.9) AS p90_min
FROM shifts GROUP BY phone_id,weekend HAVING count(*)>=5
