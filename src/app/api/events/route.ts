import { after } from "next/server";
import { pool, dbError } from "@/lib/db";
import { alertRecipient, sendAlertEmail } from "@/lib/mailer";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

export const dynamic = "force-dynamic";

/**
 * POST /api/events
 * Called every time the detector raises a drowsy / yawning alert.
 * Body: { sessionId, type: "drowsy" | "yawning", ear, mar, alarmMuted }
 * Returns the alert row if this event made 2 events within 1 minute
 * (trigger trg_high_risk_alert). Then the vehicle owner is emailed.
 * The time is taken from the database server, so browser clocks cannot
 * put an event outside its session window (trigger trg_event_in_session).
 * ageMs (optional) = how many ms ago the browser detected the event. Events
 * that waited in the browser queue during a database outage still get their
 * real detection time: detected_at = server time - ageMs (at most 10 minutes).
 */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const sessionId = Number(b?.sessionId);
  const type = b?.type;
  const ear = Number(b?.ear);
  const mar = Number(b?.mar);
  if (
    !Number.isInteger(sessionId) ||
    (type !== "drowsy" && type !== "yawning") ||
    !Number.isFinite(ear) ||
    !Number.isFinite(mar)
  ) {
    return Response.json({ error: "Invalid event data" }, { status: 400 });
  }
  const ageMs = Math.min(Math.max(Math.round(Number(b?.ageMs) || 0), 0), 600000);
  try {
    const [res] = await pool.execute<ResultSetHeader>(
      "INSERT INTO detection_event (session_id, event_type, ear, mar, alarm_muted, detected_at) " +
        "VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3) - INTERVAL ? MICROSECOND)",
      [sessionId, type, ear, mar, b?.alarmMuted ? 1 : 0, ageMs * 1000]
    );
    // trg_high_risk_alert may have written a row for this event
    const [alerts] = await pool.execute<RowDataPacket[]>(
      "SELECT alert_id, event_count, window_minutes FROM alert_log WHERE event_id = ?",
      [res.insertId]
    );
    let alert = null;
    if (alerts[0]) {
      const alertId = Number(alerts[0].alert_id);
      const rawEmail = typeof b?.alertEmail === "string" ? b.alertEmail.trim() : "";
      const overrideEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail) ? rawEmail : null;
      const ownerEmail = await alertRecipient(alertId);
      const emailTo = overrideEmail || ownerEmail;
      alert = {
        alertId,
        eventCount: alerts[0].event_count,
        windowMinutes: alerts[0].window_minutes,
        emailTo,
        emailStatus: emailTo ? "pending" : "skipped",
      };
      // send the email AFTER the response, so saving events never waits for Gmail
      after(() => sendAlertEmail(alertId, overrideEmail));
    }
    return Response.json({ eventId: res.insertId, alert }, { status: 201 });
  } catch (err) {
    return dbError(err);
  }
}
