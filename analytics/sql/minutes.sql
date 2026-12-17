WITH ranked AS (
 SELECT phone_id, measured_ms, available_ms, x_m, y_m,
        measured_ms / 60000 * 60000 AS minute_ms,
        row_number() OVER (PARTITION BY phone_id, measured_ms / 60000
            ORDER BY abs(measured_ms % 60000 - 30000), measured_ms) AS seq
 FROM positions
 WHERE accuracy_m <= 30
   AND available_ms <= 1000 * to_unixtime(
      with_timezone(CAST(date(from_unixtime(measured_ms / 1000, 'America/New_York')) + INTERVAL '1' DAY AS timestamp) +
        INTERVAL '2' HOUR, 'America/New_York'))
)
SELECT phone_id, minute_ms, available_ms, minute_ms / 3600000 * 3600000 AS hour_ms,
       date(from_unixtime(minute_ms / 1000, 'America/New_York')) AS local_date,
       concat(CAST(CAST(floor(x_m/250) AS bigint) AS varchar), ':', CAST(CAST(floor(y_m/250) AS bigint) AS varchar)) AS cell_id
FROM ranked WHERE seq=1
