-- ============================================================
-- Driver Alert AI : Drowsiness Detection System
-- MySQL schema (works on MySQL 8.0+ and MariaDB 10.5+)
-- Run:  mysql -u root -p < db/schema.sql
-- ============================================================

DROP DATABASE IF EXISTS drowsiness_db;
CREATE DATABASE drowsiness_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE drowsiness_db;

-- ------------------------------------------------------------
-- 1. driver : people who use the monitoring app
-- ------------------------------------------------------------
CREATE TABLE driver (
  driver_id   INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  full_name   VARCHAR(80)   NOT NULL,
  phone       VARCHAR(15)   NULL,
  license_no  VARCHAR(20)   NOT NULL,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (driver_id),
  UNIQUE KEY uq_driver_license (license_no)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 2. vehicle : cars / trucks / buses being driven
-- ------------------------------------------------------------
CREATE TABLE vehicle (
  vehicle_id    INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  reg_no        VARCHAR(15)   NOT NULL,
  model         VARCHAR(60)   NOT NULL,
  vehicle_type  ENUM('car','truck','bus') NOT NULL DEFAULT 'car',
  owner_email   VARCHAR(120)  NULL,      -- receives the alert email
  PRIMARY KEY (vehicle_id),
  UNIQUE KEY uq_vehicle_reg (reg_no),
  CONSTRAINT ck_vehicle_owner_email
    CHECK (owner_email IS NULL OR owner_email REGEXP '^[^@ ]+@[^@ ]+[.][^@ ]+$')
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 3. threshold_profile : EAR / MAR limits chosen by a driver
--    (same fields as ThresholdSettings in src/lib/types.ts)
-- ------------------------------------------------------------
CREATE TABLE threshold_profile (
  profile_id       INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  driver_id        INT UNSIGNED  NOT NULL,
  ear_threshold    DECIMAL(4,3)  NOT NULL DEFAULT 0.220,
  mar_threshold    DECIMAL(4,3)  NOT NULL DEFAULT 0.600,
  drowsy_duration  DECIMAL(3,1)  NOT NULL DEFAULT 2.0,
  yawn_duration    DECIMAL(3,1)  NOT NULL DEFAULT 1.5,
  PRIMARY KEY (profile_id),
  UNIQUE KEY uq_profile_values (driver_id, ear_threshold, mar_threshold,
                                drowsy_duration, yawn_duration),
  CONSTRAINT fk_profile_driver FOREIGN KEY (driver_id)
    REFERENCES driver (driver_id) ON DELETE CASCADE,
  CONSTRAINT ck_ear   CHECK (ear_threshold   BETWEEN 0.050 AND 0.500),
  CONSTRAINT ck_mar   CHECK (mar_threshold   BETWEEN 0.200 AND 1.500),
  CONSTRAINT ck_drow  CHECK (drowsy_duration BETWEEN 0.5 AND 10.0),
  CONSTRAINT ck_yawn  CHECK (yawn_duration   BETWEEN 0.5 AND 10.0)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 4. monitoring_session : one Start -> Stop run of the app.
--    This is also the link between driver and vehicle, so the
--    many-to-many "driver drives vehicle" is resolved here.
-- ------------------------------------------------------------
CREATE TABLE monitoring_session (
  session_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  driver_id       INT UNSIGNED    NOT NULL,
  vehicle_id      INT UNSIGNED    NULL,
  profile_id      INT UNSIGNED    NULL,
  started_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at        DATETIME(3)     NULL,
  -- equals driver_id while the session is open, NULL once it is closed.
  -- UNIQUE on this column = a driver can have only one open session.
  open_driver_id  INT UNSIGNED GENERATED ALWAYS AS
                    (IF(ended_at IS NULL, driver_id, NULL)) STORED,
  PRIMARY KEY (session_id),
  UNIQUE KEY uq_one_open_session (open_driver_id),
  KEY idx_session_driver_start (driver_id, started_at),
  CONSTRAINT fk_session_driver  FOREIGN KEY (driver_id)
    REFERENCES driver (driver_id) ON DELETE RESTRICT,
  CONSTRAINT fk_session_vehicle FOREIGN KEY (vehicle_id)
    REFERENCES vehicle (vehicle_id) ON DELETE SET NULL,
  CONSTRAINT fk_session_profile FOREIGN KEY (profile_id)
    REFERENCES threshold_profile (profile_id) ON DELETE SET NULL,
  CONSTRAINT ck_session_time CHECK (ended_at IS NULL OR ended_at >= started_at)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 5. detection_event : every drowsy / yawning alert
--    (same fields as DetectionEvent in src/lib/types.ts)
-- ------------------------------------------------------------
CREATE TABLE detection_event (
  event_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  session_id   BIGINT UNSIGNED NOT NULL,
  event_type   ENUM('drowsy','yawning') NOT NULL,
  ear          DECIMAL(4,3)    NOT NULL,
  mar          DECIMAL(4,3)    NOT NULL,
  alarm_muted  BOOLEAN         NOT NULL DEFAULT FALSE,
  detected_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (event_id),
  KEY idx_event_session_time (session_id, detected_at),
  KEY idx_event_type (event_type),
  CONSTRAINT fk_event_session FOREIGN KEY (session_id)
    REFERENCES monitoring_session (session_id) ON DELETE CASCADE,
  CONSTRAINT ck_event_ear CHECK (ear BETWEEN 0 AND 1),
  CONSTRAINT ck_event_mar CHECK (mar BETWEEN 0 AND 3)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- 6. alert_log : high-risk alerts for the vehicle owner
--    Rows are written by the trigger trg_high_risk_alert, never by the app.
--    The app only fills in the email columns after it tried to send the mail.
-- ------------------------------------------------------------
CREATE TABLE alert_log (
  alert_id        BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  session_id      BIGINT UNSIGNED  NOT NULL,
  event_id        BIGINT UNSIGNED  NOT NULL,
  event_count     TINYINT UNSIGNED NOT NULL,
  window_minutes  TINYINT UNSIGNED NOT NULL DEFAULT 1,
  raised_at       DATETIME(3)      NOT NULL,
  email_status    ENUM('pending','sent','failed','skipped') NOT NULL DEFAULT 'pending',
  email_to        VARCHAR(120)     NULL,
  emailed_at      DATETIME(3)      NULL,
  email_error     VARCHAR(255)     NULL,
  PRIMARY KEY (alert_id),
  UNIQUE KEY uq_alert_event (event_id),
  KEY idx_alert_session_time (session_id, raised_at),
  CONSTRAINT fk_alert_session FOREIGN KEY (session_id)
    REFERENCES monitoring_session (session_id) ON DELETE CASCADE,
  CONSTRAINT fk_alert_event FOREIGN KEY (event_id)
    REFERENCES detection_event (event_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ============================================================
-- TRIGGER : an event must fall inside its session's time window
-- ============================================================
DELIMITER //
CREATE TRIGGER trg_event_in_session
BEFORE INSERT ON detection_event
FOR EACH ROW
BEGIN
  DECLARE v_start DATETIME(3);
  DECLARE v_end   DATETIME(3);
  SELECT started_at, ended_at INTO v_start, v_end
    FROM monitoring_session
   WHERE session_id = NEW.session_id;
  IF NEW.detected_at < v_start
     OR (v_end IS NOT NULL AND NEW.detected_at > v_end) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Event time is outside the session window';
  END IF;
END//
DELIMITER ;

-- ============================================================
-- TRIGGER : 2 events (drowsy or yawning) within 1 minute in one
--           session write one row to alert_log (at most one per
--           5 minutes). The app then emails the vehicle owner.
-- ============================================================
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

-- ============================================================
-- PROCEDURE : close a session (only if it is still open)
-- ============================================================
DELIMITER //
CREATE PROCEDURE sp_end_session(IN p_session_id BIGINT UNSIGNED)
BEGIN
  UPDATE monitoring_session
     SET ended_at = CURRENT_TIMESTAMP(3)
   WHERE session_id = p_session_id
     AND ended_at IS NULL;
  SELECT ROW_COUNT() AS closed;
END//
DELIMITER ;

-- ============================================================
-- VIEWS
-- ============================================================
CREATE VIEW v_session_summary AS
SELECT s.session_id,
       d.driver_id,
       d.full_name,
       v.reg_no,
       s.started_at,
       s.ended_at,
       ROUND(TIMESTAMPDIFF(SECOND, s.started_at,
             COALESCE(s.ended_at, NOW(3))) / 60, 1)              AS duration_min,
       COALESCE(SUM(e.event_type = 'drowsy'),  0)                 AS drowsy_count,
       COALESCE(SUM(e.event_type = 'yawning'), 0)                 AS yawn_count
  FROM monitoring_session s
  JOIN driver d          ON d.driver_id  = s.driver_id
  LEFT JOIN vehicle v    ON v.vehicle_id = s.vehicle_id
  LEFT JOIN detection_event e ON e.session_id = s.session_id
 GROUP BY s.session_id, d.driver_id, d.full_name, v.reg_no,
          s.started_at, s.ended_at;

CREATE VIEW v_driver_risk AS
SELECT driver_id,
       full_name,
       COUNT(*)                                   AS sessions,
       ROUND(SUM(duration_min) / 60, 2)           AS hours_driven,
       SUM(drowsy_count)                          AS drowsy_total,
       SUM(yawn_count)                            AS yawn_total,
       ROUND(SUM(drowsy_count) / NULLIF(SUM(duration_min) / 60, 0), 2)
                                                  AS drowsy_per_hour,
       CASE
         WHEN SUM(drowsy_count) / NULLIF(SUM(duration_min) / 60, 0) >= 3 THEN 'HIGH'
         WHEN SUM(drowsy_count) / NULLIF(SUM(duration_min) / 60, 0) >= 1 THEN 'MEDIUM'
         ELSE 'LOW'
       END                                        AS risk_level
  FROM v_session_summary
 GROUP BY driver_id, full_name;

CREATE VIEW v_alert_summary AS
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

CREATE VIEW v_hourly_alerts AS
SELECT HOUR(detected_at)               AS hour_of_day,
       SUM(event_type = 'drowsy')      AS drowsy,
       SUM(event_type = 'yawning')     AS yawning
  FROM detection_event
 GROUP BY HOUR(detected_at);

-- ============================================================
-- ACCESS CONTROL (database level)
--   drowsy_app    : used by the Next.js API, can only touch app tables
--   drowsy_report : read-only, can only read the two views
-- Change the passwords before real use.
-- ============================================================
DROP USER IF EXISTS 'drowsy_app'@'localhost';
DROP USER IF EXISTS 'drowsy_report'@'localhost';
CREATE USER 'drowsy_app'@'localhost'    IDENTIFIED BY 'App@12345';
CREATE USER 'drowsy_report'@'localhost' IDENTIFIED BY 'Report@12345';

GRANT SELECT, INSERT, UPDATE ON drowsiness_db.driver             TO 'drowsy_app'@'localhost';
GRANT SELECT                 ON drowsiness_db.vehicle            TO 'drowsy_app'@'localhost';
GRANT SELECT, INSERT         ON drowsiness_db.threshold_profile  TO 'drowsy_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON drowsiness_db.monitoring_session TO 'drowsy_app'@'localhost';
GRANT SELECT, INSERT         ON drowsiness_db.detection_event    TO 'drowsy_app'@'localhost';
GRANT SELECT ON drowsiness_db.v_session_summary TO 'drowsy_app'@'localhost';
GRANT SELECT ON drowsiness_db.v_driver_risk     TO 'drowsy_app'@'localhost';
GRANT SELECT ON drowsiness_db.v_alert_summary   TO 'drowsy_app'@'localhost';
GRANT SELECT ON drowsiness_db.v_hourly_alerts   TO 'drowsy_app'@'localhost';
GRANT SELECT ON drowsiness_db.alert_log         TO 'drowsy_app'@'localhost';
-- the app may only fill in the email result, never change the alert itself
GRANT UPDATE (email_status, email_to, emailed_at, email_error)
             ON drowsiness_db.alert_log         TO 'drowsy_app'@'localhost';
GRANT EXECUTE ON PROCEDURE drowsiness_db.sp_end_session TO 'drowsy_app'@'localhost';

GRANT SELECT ON drowsiness_db.v_session_summary TO 'drowsy_report'@'localhost';
GRANT SELECT ON drowsiness_db.v_driver_risk     TO 'drowsy_report'@'localhost';
GRANT SELECT ON drowsiness_db.v_alert_summary   TO 'drowsy_report'@'localhost';
GRANT SELECT ON drowsiness_db.v_hourly_alerts   TO 'drowsy_report'@'localhost';
FLUSH PRIVILEGES;
