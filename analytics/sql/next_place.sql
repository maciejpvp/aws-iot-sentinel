WITH decisions AS (
 SELECT phone_id, decision_ms, origin, dow, period_id, destination AS actual, local_date
 FROM departures WHERE decision_ms IS NOT NULL AND decision_ms<end_ms AND origin IS NOT NULL
), contexts AS (
 SELECT d.phone_id,d.decision_ms,h.destination,level_id
 FROM decisions d JOIN departures h ON d.phone_id=h.phone_id
 CROSS JOIN UNNEST(ARRAY[1,2,3,4]) AS c(level_id)
 WHERE h.label_ms<=d.decision_ms AND h.end_ms<d.decision_ms AND h.destination IS NOT NULL
 AND (level_id=4 OR (h.origin=d.origin AND (
     level_id=3 OR (level_id=2 AND (h.dow<=5)=(d.dow<=5))
     OR (level_id=1 AND h.dow=d.dow AND h.period_id=d.period_id))))
), votes AS (
 SELECT phone_id,decision_ms,level_id,destination,count(*) AS n
 FROM contexts GROUP BY 1,2,3,4
), counts AS (
 SELECT *,sum(n) OVER (PARTITION BY phone_id,decision_ms,level_id) AS sample_count,
  row_number() OVER (PARTITION BY phone_id,decision_ms,level_id ORDER BY n DESC,destination) AS ordinal,
  IF(level_id=4,'baseline','transitions-v1') AS model
 FROM votes
), ranked AS (
 SELECT *,min(level_id) OVER (PARTITION BY phone_id,decision_ms,model) AS selected
 FROM counts WHERE sample_count>=5 OR level_id=4
)
SELECT d.phone_id,d.decision_ms,d.origin AS from_place_id,d.local_date,m.model,
 coalesce(r.ordinal,0) AS rank,r.destination AS candidate_id,CAST(r.n AS double)/r.sample_count AS share,
 coalesce(r.sample_count,0) AS sample_count,r.level_id,IF(r.ordinal IS NULL,'insufficient_data','ok') AS status,
 d.actual
FROM decisions d CROSS JOIN UNNEST(ARRAY['baseline','transitions-v1']) AS m(model)
LEFT JOIN ranked r ON r.phone_id=d.phone_id AND r.decision_ms=d.decision_ms AND r.model=m.model
 AND r.level_id=r.selected AND r.ordinal<=IF(m.model='baseline',1,3)
