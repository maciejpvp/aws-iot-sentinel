WITH decisions AS (
 SELECT phone_id,decision_ms,model,max(rank)>0 AS answered,
 max(IF(rank=1 AND candidate_id=actual,1,0)) AS top_one,
 max(IF(rank BETWEEN 1 AND 3 AND candidate_id=actual,1,0)) AS top_three
 FROM next_place
 WHERE actual IS NOT NULL AND local_date>(SELECT max(local_date)-INTERVAL '7' DAY FROM minutes)
 GROUP BY 1,2,3
), targets AS (
 SELECT model,count(*) AS cases,count_if(answered) AS answers,
 avg(IF(answered,top_one,NULL)) AS top1, avg(IF(answered,top_three,NULL)) AS top3
 FROM decisions GROUP BY model
), errors AS (
 SELECT count(*) AS windows,count_if(predicted_device_minutes IS NOT NULL AND baseline IS NOT NULL) AS covered,
 avg(IF(baseline IS NOT NULL,abs(actual-predicted_device_minutes),NULL)) AS mae,
 avg(IF(predicted_device_minutes IS NOT NULL,abs(actual-baseline),NULL)) AS baseline_mae
 FROM activity WHERE hour_ms>(SELECT max(hour_ms)-7*86400000 FROM hourly)
)
SELECT * FROM targets CROSS JOIN errors
