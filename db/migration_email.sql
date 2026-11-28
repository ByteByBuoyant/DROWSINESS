-- ============================================================
-- Migration: email alerts to the vehicle owner
-- Run this ONCE on a database that was created with the old
-- schema.sql (before email alerts were added):
--   mysql -u root drowsiness_db < db/migration_email.sql
-- A fresh install does not need it: schema.sql already has all of this.
-- ============================================================
USE drowsiness_db;

-- 1. owner email on each vehicle
ALTER TABLE vehicle
  ADD COLUMN owner_email VARCHAR(120) NULL AFTER vehicle_type,
  ADD CONSTRAINT ck_vehicle_owner_email
    CHECK (owner_email IS NULL OR owner_email REGEXP '^[^@ ]+@[^@ ]+[.][^@ ]+$');

-- 2. alert_log keeps the email result
ALTER TABLE alert_log
  CHANGE drowsy_count event_count TINYINT UNSIGNED NOT NULL,
  MODIFY window_minutes TINYINT UNSIGNED NOT NULL DEFAULT 1,
  ADD COLUMN email_status ENUM('pending','sent','failed','skipped') NOT NULL DEFAULT 'pending',
  ADD COLUMN email_to     VARCHAR(120) NULL,
  ADD COLUMN emailed_at   DATETIME(3)  NULL,
  ADD COLUMN email_error  VARCHAR(255) NULL;

-- old alerts were never emailed
UPDATE alert_log SET email_status = 'skipped', email_error = 'Raised before email alerts existed';

-- 3. new rule: 2 events (drowsy or yawning) within 1 minute, at most one alert per 5 minutes
DROP TRIGGER IF EXISTS trg_high_risk_alert;
DELIMITER //
CREATE TRIGGER trg_high_risk_alert
AFTER INSERT ON detection_event
FOR EACH ROW
BEGIN
  DECLARE v_cnt INT DEFAULT 0;
  SELECT COUNT(*) INTO v_cnt
    FROM detection_event
   WHERE session_id = NEW.session_id
     AND detected_at >  NEW.detected_at - INTERVAL 1 MINUTE
     AND detected_at <= NEW.detected_at;
  IF v_cnt >= 2 AND NOT EXISTS (
       SELECT 1 FROM alert_log
        WHERE session_id = NEW.session_id
          AND raised_at > NEW.detected_at - INTERVAL 5 MINUTE) THEN
    INSERT INTO alert_log (session_id, event_id, event_count, window_minutes, raised_at)
    VALUES (NEW.session_id, NEW.event_id, v_cnt, 1, NEW.detected_at);
  END IF;
END//
DELIMITER ;

-- 4. the view shows the email result too
CREATE OR REPLACE VIEW v_alert_summary AS
SELECT a.alert_id,
       a.session_id,
       d.full_name,
       v.reg_no,
       a.event_count,
       a.window_minutes,
       a.raised_at,
       a.email_status,
       a.email_to,
       a.emailed_at,
       a.email_error
  FROM alert_log a
  JOIN monitoring_session s ON s.session_id = a.session_id
  JOIN driver d             ON d.driver_id  = s.driver_id
  LEFT JOIN vehicle v       ON v.vehicle_id = s.vehicle_id;

-- 5. the app may only fill in the email result
GRANT UPDATE (email_status, email_to, emailed_at, email_error)
  ON drowsiness_db.alert_log TO 'drowsy_app'@'localhost';
