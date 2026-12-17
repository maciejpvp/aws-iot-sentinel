WITH scores AS (
 SELECT v.phone_id,place_id,eligible_days,sum(came_back) AS support_days,
   sum(long_stay) AS long_days,sum(first_trip) AS departure_days,
   CAST(sum(came_back+long_stay+first_trip) AS double)/(3*eligible_days) AS score
 FROM votes v
 GROUP BY v.phone_id,place_id,eligible_days
), ranked AS (
 SELECT *,row_number() OVER (PARTITION BY phone_id ORDER BY score DESC,place_id) AS ordinal,
 lead(score) OVER (PARTITION BY phone_id ORDER BY score DESC,place_id) AS runner_up_score
 FROM scores
)
SELECT r.*, CASE WHEN eligible_days<7 THEN 'insufficient_data'
 WHEN score<0.6 OR score-coalesce(runner_up_score,0)<0.15 THEN 'ambiguous'
 ELSE 'stable' END AS status
FROM ranked r
