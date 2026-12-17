SELECT t.*, a.place_id AS origin, b.place_id AS destination,
   c.decision_ms, c.confirmed_ms, d.decision_ms AS label_ms,
   date(from_unixtime(t.start_ms/1000,'America/New_York')) AS local_date,
   day_of_week(from_unixtime(c.decision_ms/1000,'America/New_York')) AS dow,
   hour(from_unixtime(c.decision_ms/1000,'America/New_York')) / 3 AS period_id,
   a.end_ms-a.start_ms AS prior_dwell_ms, b.end_ms-b.start_ms AS next_dwell_ms
FROM trips t JOIN visits a ON t.from_visit_id=a.visit_id
JOIN visits b ON t.to_visit_id=b.visit_id
LEFT JOIN confirmations c ON c.visit_id=a.visit_id
LEFT JOIN confirmations d ON d.visit_id=b.visit_id
