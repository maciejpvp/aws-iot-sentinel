-- One 60-bit mask per UTC hour. Repeated local hours remain distinct.
 SELECT phone_id,local_date,hour_ms,
 bitwise_or_agg(bitwise_left_shift(BIGINT '1',CAST((minute_ms-hour_ms)/60000 AS integer))) AS mask
 FROM minutes GROUP BY 1,2,3
