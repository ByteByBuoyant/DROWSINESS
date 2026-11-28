-- Sample data for testing. Run after schema.sql:
--   mysql -u root -p drowsiness_db < db/seed.sql
USE drowsiness_db;

INSERT INTO driver (full_name, phone, license_no) VALUES
  ('Samriddhi', '9876500011', 'UK0720230001234'),
  ('Piyush',    '9876500022', 'UK0720230005678'),
  ('Vaibhav',   '9876500033', 'UK0720230009012');

INSERT INTO vehicle (reg_no, model, vehicle_type) VALUES
  ('UK07AB1234', 'Porsche 911 GT3 RS',   'car'),
  ('UK07CD5678', 'Mercedes-AMG G63',     'car'),
  ('UK08EF9012', 'BMW M5 Competition',   'car');

INSERT INTO threshold_profile
  (driver_id, ear_threshold, mar_threshold, drowsy_duration, yawn_duration) VALUES
  (1, 0.220, 0.600, 2.0, 1.5),
  (2, 0.220, 0.600, 2.0, 1.5),
  (2, 0.250, 0.550, 1.5, 1.0),
  (3, 0.200, 0.650, 2.5, 2.0);

INSERT INTO monitoring_session
  (driver_id, vehicle_id, profile_id, started_at, ended_at) VALUES
  (1, 1, 1, '2026-10-10 08:00:00.000', '2026-10-10 09:30:00.000'),
  (1, 2, 1, '2026-10-11 14:00:00.000', '2026-10-11 16:00:00.000'),
  (2, 1, 3, '2026-10-10 22:00:00.000', '2026-10-11 00:30:00.000'),
  (2, 3, 2, '2026-10-12 06:00:00.000', '2026-10-12 07:00:00.000'),
  (3, 2, 4, '2026-10-12 13:00:00.000', '2026-10-12 14:30:00.000'),
  (3, 2, 4, '2026-10-13 01:00:00.000', '2026-10-13 03:00:00.000');

INSERT INTO detection_event (session_id, event_type, ear, mar, alarm_muted, detected_at) VALUES
  (1, 'yawning', 0.281, 0.702, FALSE, '2026-10-10 08:40:10.000'),
  (1, 'drowsy',  0.154, 0.311, FALSE, '2026-10-10 09:10:44.000'),
  (2, 'yawning', 0.270, 0.655, FALSE, '2026-10-11 14:50:02.000'),
  (2, 'yawning', 0.265, 0.688, FALSE, '2026-10-11 15:20:31.000'),
  (2, 'drowsy',  0.171, 0.340, FALSE, '2026-10-11 15:45:09.000'),
  (3, 'yawning', 0.250, 0.710, FALSE, '2026-10-10 22:40:12.000'),
  (3, 'drowsy',  0.140, 0.290, FALSE, '2026-10-10 23:05:50.000'),
  (3, 'drowsy',  0.133, 0.301, FALSE, '2026-10-10 23:21:17.000'),
  (3, 'drowsy',  0.128, 0.322, TRUE,  '2026-10-10 23:48:03.000'),
  (3, 'yawning', 0.244, 0.735, FALSE, '2026-10-11 00:10:40.000'),
  (4, 'yawning', 0.290, 0.640, FALSE, '2026-10-12 06:30:25.000'),
  (5, 'drowsy',  0.160, 0.305, FALSE, '2026-10-12 13:55:19.000'),
  (5, 'drowsy',  0.150, 0.300, FALSE, '2026-10-12 14:02:10.000'),
  (5, 'drowsy',  0.142, 0.296, FALSE, '2026-10-12 14:05:30.000'),
  (5, 'yawning', 0.262, 0.690, FALSE, '2026-10-12 14:05:50.000'),
  (5, 'drowsy',  0.138, 0.310, FALSE, '2026-10-12 14:09:40.000'),
  (6, 'yawning', 0.230, 0.700, FALSE, '2026-10-13 01:20:08.000'),
  (6, 'drowsy',  0.119, 0.280, FALSE, '2026-10-13 01:35:40.000'),
  (6, 'drowsy',  0.125, 0.293, FALSE, '2026-10-13 01:52:11.000'),
  (6, 'drowsy',  0.111, 0.310, FALSE, '2026-10-13 02:10:57.000'),
  (6, 'drowsy',  0.108, 0.287, FALSE, '2026-10-13 02:31:33.000'),
  (6, 'yawning', 0.240, 0.745, FALSE, '2026-10-13 02:45:02.000');

-- The two events of session 5 at 14:05:30 and 14:05:50 are within one minute,
-- so trg_high_risk_alert has written one alert. It is sample data: no email.
UPDATE alert_log
   SET email_status = 'skipped', email_error = 'Sample data, no email sent'
 WHERE email_status = 'pending';

-- Put the email of the vehicle owner who should get the alerts, for example:
-- UPDATE vehicle SET owner_email = 'owner@gmail.com' WHERE vehicle_id = 1;
