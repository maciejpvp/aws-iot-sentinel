-- One 60-bit mask per UTC hour. Repeated local hours remain distinct.
WITH coverage AS (
 SELECT phone_id,local_date,hour_ms,
 bitwise_or_agg(bitwise_left_shift(BIGINT '1',CAST((minute_ms-hour_ms)/60000 AS integer))) AS mask
 FROM minutes GROUP BY 1,2,3
), observed AS (
 SELECT a.phone_id AS phone_a,b.phone_id AS phone_b,a.local_date,sum(bit_count(bitwise_and(a.mask,b.mask),64))*60 AS both_observed_s
 FROM coverage a JOIN coverage b ON a.hour_ms=b.hour_ms AND a.phone_id<b.phone_id
 WHERE bitwise_and(a.mask,b.mask)<>0
 GROUP BY 1,2,3
), together AS (
 SELECT phone_a,phone_b, date(from_unixtime(ms/1000,'America/New_York')) AS local_date,
 count(*)*60 AS together_s, count_if(kind='moving')*60 AS moving_s,
 count_if(kind='stationary')*60 AS stationary_s,count(DISTINCT encounter_id) AS episodes,
 count(DISTINCT kind) AS context_count
 FROM encounters CROSS JOIN UNNEST(sequence(start_ms,end_ms-1,60000)) AS u(ms)
 GROUP BY 1,2,3
)
SELECT o.*,coalesce(together_s,0) AS together_s, coalesce(moving_s,0) AS moving_s,
 coalesce(stationary_s,0) AS stationary_s,coalesce(episodes,0) AS episodes,coalesce(context_count,0) AS context_count
FROM observed o LEFT JOIN together t ON o.phone_a=t.phone_a AND o.phone_b=t.phone_b AND o.local_date=t.local_date
