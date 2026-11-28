# Email alerts to the vehicle owner

When a driver has **2 events (drowsy or yawning) within 1 minute**, the database trigger
`trg_high_risk_alert` writes one row to `alert_log` (at most one alert per 5 minutes per session).
The app then emails the owner of the vehicle chosen for that session, from your Gmail account.

## Flow

1. `POST /api/events` saves the event. The trigger may add an `alert_log` row.
2. The API answers at once with the alert (`emailStatus: "pending"`), so saving events never waits for Gmail.
3. In the background (Next.js `after()`), `src/lib/mailer.ts` sends the mail with nodemailer and Gmail SMTP.
4. The result is written back to `alert_log`: `email_status` = `sent`, `failed` or `skipped`, plus `email_to`, `emailed_at`, `email_error`.
5. The page asks `GET /api/alerts/:id` every 2 s and updates the red banner ("Alert email sent to ...").
6. The History page shows every alert with its email result (view `v_alert_summary`).

## Database changes

| Object | Change |
|---|---|
| `vehicle.owner_email` | New column, `NULL` allowed, CHECK that it looks like an email |
| `alert_log` | `drowsy_count` renamed to `event_count`; new columns `email_status`, `email_to`, `emailed_at`, `email_error` |
| `trg_high_risk_alert` | New rule: 2 events within 1 minute, at most one alert per 5 minutes |
| `v_alert_summary` | Shows the email columns |
| `drowsy_app` grants | `UPDATE` only on the 4 email columns of `alert_log` (the app still cannot change or delete an alert) |

Existing database: run `db/migration_email.sql` once. New install: `db/schema.sql` already has everything.

## Setup

1. Turn on 2-Step Verification for the Gmail account that will send the mail, then create an App Password
   (Google Account > Security > 2-Step Verification > App passwords). It looks like `abcd efgh ijkl mnop`.
2. In `.env.local`:
   ```
   SMTP_USER=yourgmail@gmail.com
   SMTP_PASS=abcd efgh ijkl mnop
   ```
3. Set the owner email of a vehicle:
   ```
   mysql -u root -e "UPDATE drowsiness_db.vehicle SET owner_email='owner@gmail.com' WHERE vehicle_id=1;"
   ```
4. Restart `npm run dev`, pick that vehicle, start monitoring, and close your eyes or yawn twice within a minute.

## Tested (local test mail server, MariaDB 10.11)

| Case | Result |
|---|---|
| Vehicle with owner email | Mail received with driver, phone, vehicle and time; `email_status = sent` |
| Third event right after | No second alert (5-minute rule) |
| Vehicle without owner email, or no vehicle | `skipped`, "No owner email for this vehicle" |
| Mail server down | `failed`, error text saved; the event itself is still saved |
| `UPDATE vehicle SET owner_email='bad-email'` | Refused by `ck_vehicle_owner_email` |

Not tested here: sending through the real Gmail server (needs your account and App Password).
