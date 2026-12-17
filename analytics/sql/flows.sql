SELECT d.start_ms/3600000*3600000 AS hour_ms,
 concat(CAST(CAST(floor(a.x_m/250) AS bigint) AS varchar),':',CAST(CAST(floor(a.y_m/250) AS bigint) AS varchar)) AS origin_cell_id,
 concat(CAST(CAST(floor(b.x_m/250) AS bigint) AS varchar),':',CAST(CAST(floor(b.y_m/250) AS bigint) AS varchar)) AS destination_cell_id,
 count(*) AS trips,count(DISTINCT d.phone_id) AS unique_phones
FROM departures d JOIN visits a ON d.from_visit_id=a.visit_id
JOIN visits b ON d.to_visit_id=b.visit_id WHERE d.origin<>d.destination
GROUP BY 1,2,3
