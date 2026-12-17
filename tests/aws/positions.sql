SELECT phone_id, measured_ms, lat_deg, lon_deg, accuracy_m,
       available_ms, x_m, y_m, gap_s, quality_flag
FROM positions
WHERE run_id = 'r01' AND release_id = 'duplicate' AND event_date = '2026-03-02'
ORDER BY phone_id, measured_ms
