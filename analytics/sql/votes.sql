WITH limits AS (SELECT max(local_date) AS last_day FROM minutes),
eligible AS (
 SELECT m.phone_id,m.local_date
 FROM minutes m CROSS JOIN limits
 WHERE m.local_date>last_day-INTERVAL '28' DAY
 GROUP BY m.phone_id,m.local_date
 HAVING count(*)>=0.75*date_diff('minute',with_timezone(CAST(local_date AS timestamp),'America/New_York'),
    with_timezone(CAST(local_date+INTERVAL '1' DAY AS timestamp),'America/New_York'))
), totals AS (
 SELECT phone_id,count(*) AS eligible_days FROM eligible GROUP BY phone_id
), first_trip AS (
 SELECT phone_id,local_date,min_by(origin,start_ms) AS first_origin
 FROM departures WHERE prior_dwell_ms>=21600000 AND decision_ms IS NOT NULL GROUP BY phone_id,local_date
), votes AS (
 SELECT s.phone_id,s.local_date,s.place_id,
   max(IF(s.returned,1,0)) AS came_back, IF(sum(s.dwell_s)>=21600,1,0) AS long_stay,
   max(IF(f.first_origin=s.place_id,1,0)) AS first_trip
 FROM stays s JOIN eligible e ON s.phone_id=e.phone_id AND s.local_date=e.local_date
 LEFT JOIN first_trip f ON s.phone_id=f.phone_id AND s.local_date=f.local_date
 WHERE s.place_id IS NOT NULL
 GROUP BY s.phone_id,s.local_date,s.place_id
)
SELECT v.*,eligible_days FROM votes v JOIN totals t ON v.phone_id=t.phone_id
