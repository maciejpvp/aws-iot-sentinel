WITH area AS (
 SELECT hour_ms, count(DISTINCT phone_id) AS observed_phones_in_area, max(available_ms) AS known_ms
 FROM minutes GROUP BY hour_ms
), cells AS (
 SELECT hour_ms, cell_id, count(DISTINCT phone_id) AS unique_phones, count(*) AS device_minutes
 FROM minutes GROUP BY hour_ms, cell_id
)
SELECT cells.hour_ms,cells.cell_id,cells.unique_phones,cells.device_minutes, area.observed_phones_in_area, area.known_ms
FROM cells JOIN area ON area.hour_ms=cells.hour_ms
