WITH hours AS (
 SELECT hour_ms,max(known_ms) AS known_ms,
 from_unixtime(hour_ms/1000,'America/New_York') AS ts
 FROM hourly GROUP BY hour_ms
), slots AS (
 SELECT *,hour(ts)=hour(ts - INTERVAL '1' HOUR) OR hour(ts)=hour(ts + INTERVAL '1' HOUR) AS repeated FROM hours
), pairs AS (
 SELECT t.hour_ms,t.decision_ms,h.hour_ms AS previous_ms,
 date_diff('day',date(h.ts),date(t.ts)) AS age_days
 FROM (SELECT *, CAST(1000*to_unixtime(date_trunc('day',ts)) AS bigint)-1 AS decision_ms FROM slots) t
 JOIN slots h ON hour(t.ts)=hour(h.ts) AND day_of_week(t.ts)=day_of_week(h.ts)
 WHERE date_diff('day',date(h.ts),date(t.ts)) BETWEEN 7 AND 28 AND h.known_ms<=t.decision_ms
 AND (NOT t.repeated AND NOT h.repeated OR timezone_hour(h.ts)=timezone_hour(t.ts))
), cells AS (
 SELECT cell_id,min(known_ms) AS first_ms FROM hourly GROUP BY cell_id
), samples AS (
 SELECT p.hour_ms,p.decision_ms,c.cell_id,p.age_days,coalesce(h.device_minutes,0) AS n
 FROM pairs p CROSS JOIN cells c
 LEFT JOIN hourly h ON h.cell_id=c.cell_id AND h.hour_ms=p.previous_ms
 WHERE c.first_ms<=p.decision_ms
), forecasts AS (
 SELECT cell_id,hour_ms,decision_ms,count(*) AS sample_hours,
 array_sort(array_agg(n)) AS ordered,max(IF(age_days=7,n,NULL)) AS baseline
 FROM samples GROUP BY 1,2,3
)
SELECT f.cell_id,f.hour_ms,f.decision_ms,f.sample_hours,f.baseline,
 IF(sample_hours>=3,(ordered[(sample_hours+1)/2]+ordered[(sample_hours+2)/2])/CAST(2 AS double),NULL) AS predicted_device_minutes,
 IF(sample_hours>=3,'ok','insufficient_data') AS status,coalesce(a.device_minutes,0) AS actual
FROM forecasts f LEFT JOIN hourly a ON a.cell_id=f.cell_id AND a.hour_ms=f.hour_ms
