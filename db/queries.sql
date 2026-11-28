-- Useful queries and integrity tests. Run after schema.sql + seed.sql:
--   mysql -u root -p drowsiness_db < db/queries.sql
USE drowsiness_db;

-- Q1. All sessions of one driver with event counts (uses the view)
SELECT session_id, reg_no, started_at, duration_min, drowsy_count, yawn_count
  FROM v_session_summary
 WHERE full_name = 'Kabir Bisht'
 ORDER BY started_at DESC;

-- Q2. Risk ranking of drivers (view built on a view)
SELECT full_name, hours_driven, drowsy_total, drowsy_per_hour, risk_level
  FROM v_driver_risk
 ORDER BY drowsy_per_hour DESC;

-- Q3. Which hour of the day is most dangerous? (GROUP BY on a function)
SELECT HOUR(detected_at) AS hour_of_day, COUNT(*) AS drowsy_events
  FROM detection_event
 WHERE event_type = 'drowsy'
 GROUP BY HOUR(detected_at)
 ORDER BY drowsy_events DESC, hour_of_day
 LIMIT 5;

-- Q4. Vehicles with more than 2 drowsy events (JOIN + HAVING)
SELECT v.reg_no, v.model, COUNT(*) AS drowsy_events
  FROM detection_event e
  JOIN monitoring_session s ON s.session_id = e.session_id
  JOIN vehicle v            ON v.vehicle_id = s.vehicle_id
 WHERE e.event_type = 'drowsy'
 GROUP BY v.vehicle_id, v.reg_no, v.model
HAVING COUNT(*) > 2;

-- Q5. Drivers whose drowsy total is above the average driver (subquery)
SELECT d.full_name, x.drowsy_total
  FROM driver d
  JOIN (SELECT driver_id, SUM(drowsy_count) AS drowsy_total
          FROM v_session_summary GROUP BY driver_id) x ON x.driver_id = d.driver_id
 WHERE x.drowsy_total > (SELECT AVG(t.c)
                           FROM (SELECT SUM(drowsy_count) AS c
                                   FROM v_session_summary
                                  GROUP BY driver_id) t);

-- Q6. Average EAR and MAR at the moment of each kind of alert
SELECT event_type, COUNT(*) AS events,
       ROUND(AVG(ear), 3) AS avg_ear, ROUND(AVG(mar), 3) AS avg_mar
  FROM detection_event
 GROUP BY event_type;

-- Q7. Transaction: start a session and log its first event together
START TRANSACTION;
  INSERT INTO monitoring_session (driver_id, vehicle_id, profile_id)
  VALUES (1, 1, 1);
  SET @sid = LAST_INSERT_ID();
  INSERT INTO detection_event (session_id, event_type, ear, mar)
  VALUES (@sid, 'drowsy', 0.150, 0.300);
COMMIT;
SELECT session_id, ended_at IS NULL AS is_open,
       (SELECT COUNT(*) FROM detection_event WHERE session_id = @sid) AS events
  FROM monitoring_session WHERE session_id = @sid;

-- Q8. Close it with the stored procedure
CALL sp_end_session(@sid);
SELECT session_id, ended_at IS NOT NULL AS is_closed FROM monitoring_session WHERE session_id = @sid;

-- Q9. Check which index MySQL picks for the event list of one session.
--     On this 19-row seed MySQL may prefer a plain scan; on a large table
--     it uses idx_event_session_time (see the benchmark in the report).
EXPLAIN SELECT event_id, event_type, detected_at
          FROM detection_event
         WHERE session_id = 6
         ORDER BY detected_at;

-- Q10. Manager alerts raised by trg_high_risk_alert (view)
SELECT alert_id, full_name, reg_no, drowsy_count, raised_at
  FROM v_alert_summary
 ORDER BY raised_at DESC;

-- Q11. Alerts per hour of the day (view, feeds the chart on the history page)
SELECT hour_of_day, drowsy, yawning
  FROM v_hourly_alerts
 ORDER BY hour_of_day;

-- ============================================================
-- INTEGRITY TESTS : each statement below must FAIL
-- (run them one by one in the mysql client)
-- ============================================================
-- T1. Event for a session that does not exist -> foreign key error
-- INSERT INTO detection_event (session_id, event_type, ear, mar) VALUES (9999, 'drowsy', 0.15, 0.30);

-- T2. Second open session for the same driver -> unique key error
-- INSERT INTO monitoring_session (driver_id) VALUES (2);
-- INSERT INTO monitoring_session (driver_id) VALUES (2);

-- T3. Event after the session was closed -> trigger error
-- INSERT INTO detection_event (session_id, event_type, ear, mar, detected_at)
-- VALUES (1, 'drowsy', 0.15, 0.30, '2026-10-20 10:00:00');

-- T4. Impossible threshold -> CHECK constraint error
-- INSERT INTO threshold_profile (driver_id, ear_threshold) VALUES (1, 0.900);

-- T5. Duplicate licence number -> unique key error
-- INSERT INTO driver (full_name, license_no) VALUES ('Test', 'UK0720230001234');

-- T6. Delete a driver who has sessions -> RESTRICT error
-- DELETE FROM driver WHERE driver_id = 1;

-- T7. Wrong event type -> ENUM error
-- INSERT INTO detection_event (session_id, event_type, ear, mar) VALUES (1, 'sleepy', 0.15, 0.30);

-- ============================================================
-- ALERT TRIGGER TESTS (run on a fresh seed; session 7 is a new open session)
-- ============================================================
-- A1. Two drowsy events in 10 minutes -> no alert
-- A2. Third drowsy event inside the same 10 minutes -> exactly one alert
-- A3. Fourth drowsy event 1 minute later -> still one alert (no repeat)
-- A4. Yawning events never count
-- Example:
-- INSERT INTO monitoring_session (driver_id) VALUES (1);          -- session 7
-- INSERT INTO detection_event (session_id,event_type,ear,mar) VALUES (7,'drowsy',0.15,0.3);
-- INSERT INTO detection_event (session_id,event_type,ear,mar) VALUES (7,'drowsy',0.15,0.3);
-- SELECT COUNT(*) FROM alert_log WHERE session_id = 7;            -- 0
-- INSERT INTO detection_event (session_id,event_type,ear,mar) VALUES (7,'drowsy',0.15,0.3);
-- SELECT COUNT(*) FROM alert_log WHERE session_id = 7;            -- 1
