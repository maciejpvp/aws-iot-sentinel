WITH coverage AS (
 SELECT phone_id, local_date, count(*) AS observed_minutes,
    CAST(1000*to_unixtime(with_timezone(CAST(local_date AS timestamp),'America/New_York')) AS bigint) AS day_start,
    CAST(1000*to_unixtime(with_timezone(CAST(local_date + INTERVAL '1' DAY AS timestamp),'America/New_York')) AS bigint) AS day_end,
    max(minute_ms) AS last_minute
 FROM minutes GROUP BY phone_id, local_date
), ordered AS (
 SELECT v.*, lag(end_ms) OVER (PARTITION BY phone_id,place_id ORDER BY start_ms) AS previous_end
 FROM visits v
)
SELECT v.phone_id, v.visit_id, v.place_id, d.local_date, v.start_ms, v.end_ms, v.is_open,
   greatest(v.start_ms,d.day_start) AS segment_start,
   least(coalesce(v.end_ms,d.last_minute),d.day_end) AS segment_end,
   (least(coalesce(v.end_ms,d.last_minute),d.day_end)-greatest(v.start_ms,d.day_start))/1000.0 AS dwell_s,
   v.start_ms>=d.day_start AS arrival, v.end_ms<d.day_end AS departure,
   v.start_ms-v.previous_end>=14400000 AND v.start_ms>=d.day_start AS returned,
   d.observed_minutes*60000.0/(d.day_end-d.day_start) AS day_coverage
FROM ordered v JOIN coverage d ON v.phone_id=d.phone_id
WHERE v.start_ms<d.day_end AND coalesce(v.end_ms,d.last_minute)>d.day_start
