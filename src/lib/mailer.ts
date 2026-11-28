import nodemailer, { type Transporter } from "nodemailer";
import type { RowDataPacket } from "mysql2";
import { pool } from "./db";

// ──────────────────────────────────────────────
// Alert email to the vehicle owner (Gmail SMTP)
//
// .env.local needs:
//   SMTP_USER=yourgmail@gmail.com
//   SMTP_PASS=xxxx xxxx xxxx xxxx   (a Gmail App Password, not your normal password)
// Optional (only for testing with another mail server):
//   SMTP_HOST, SMTP_PORT, SMTP_SECURE=0
// ──────────────────────────────────────────────

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;
  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE !== "0" : port === 465;
  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: (process.env.SMTP_PASS || "").replace(/\s+/g, "") }
      : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transporter;
}

/** Writes the result of the email into alert_log (the app may only change these columns). */
async function saveResult(
  alertId: number,
  status: "sent" | "failed" | "skipped",
  to: string | null,
  error: string | null
) {
  await pool.execute(
    "UPDATE alert_log SET email_status = ?, email_to = ?, email_error = ?, " +
      "emailed_at = IF(? = 'sent', CURRENT_TIMESTAMP(3), NULL) WHERE alert_id = ?",
    [status, to, error ? error.slice(0, 255) : null, status, alertId]
  );
}

/** Looks up who should get the alert. Returns null if the vehicle has no owner email. */
export async function alertRecipient(alertId: number): Promise<string | null> {
  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT v.owner_email FROM alert_log a " +
      "JOIN monitoring_session s ON s.session_id = a.session_id " +
      "LEFT JOIN vehicle v ON v.vehicle_id = s.vehicle_id WHERE a.alert_id = ?",
    [alertId]
  );
  return (rows[0]?.owner_email as string | null) ?? null;
}

/**
 * Sends the alert email and stores the result in alert_log.
 * Never throws: a mail problem must not break event saving.
 */
export async function sendAlertEmail(alertId: number, overrideEmail?: string | null): Promise<void> {
  let to: string | null = null;
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT a.alert_id, a.event_count, a.window_minutes, a.raised_at, " +
        "d.full_name, d.phone, v.reg_no, v.model, v.owner_email " +
        "FROM alert_log a " +
        "JOIN monitoring_session s ON s.session_id = a.session_id " +
        "JOIN driver d ON d.driver_id = s.driver_id " +
        "LEFT JOIN vehicle v ON v.vehicle_id = s.vehicle_id " +
        "WHERE a.alert_id = ?",
      [alertId]
    );
    const a = rows[0];
    if (!a) return;
    const recipient = (overrideEmail && overrideEmail.trim()) || a.owner_email || null;
    to = recipient;

    if (!recipient) {
      await saveResult(alertId, "skipped", null, "No owner email for this vehicle");
      return;
    }
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
      await saveResult(alertId, "failed", recipient, "SMTP_USER or SMTP_PASS missing in .env.local");
      return;
    }

    const when = new Date(a.raised_at).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "medium",
    });
    const vehicle = a.reg_no ? `${a.reg_no} (${a.model})` : "not selected";
    const text =
      `Drowsiness alert\n\n` +
      `Driver: ${a.full_name}${a.phone ? ` (phone ${a.phone})` : ""}\n` +
      `Vehicle: ${vehicle}\n` +
      `Time: ${when}\n\n` +
      `${a.event_count} drowsy or yawning events were detected within ${a.window_minutes} minute.\n` +
      `Please contact the driver and ask them to stop and take a break.\n\n` +
      `Driver Alert AI (alert #${a.alert_id})`;
    const html =
      `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">` +
      `<h2 style="color:#c62828;margin:0 0 12px">Drowsiness alert</h2>` +
      `<table cellpadding="4" style="border-collapse:collapse">` +
      `<tr><td><b>Driver</b></td><td>${esc(a.full_name)}${a.phone ? ` (phone ${esc(a.phone)})` : ""}</td></tr>` +
      `<tr><td><b>Vehicle</b></td><td>${esc(vehicle)}</td></tr>` +
      `<tr><td><b>Time</b></td><td>${esc(when)}</td></tr>` +
      `<tr><td><b>Events</b></td><td>${a.event_count} within ${a.window_minutes} minute</td></tr>` +
      `</table>` +
      `<p>Please contact the driver and ask them to stop and take a break.</p>` +
      `<p style="color:#888;font-size:12px">Driver Alert AI, alert #${a.alert_id}</p></div>`;

    await getTransporter().sendMail({
      from: `"Driver Alert AI" <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: `Drowsiness alert: ${a.full_name}${a.reg_no ? `, ${a.reg_no}` : ""}`,
      text,
      html,
    });
    await saveResult(alertId, "sent", recipient, null);
  } catch (err) {
    const msg = (err as Error).message || "Unknown mail error";
    try {
      await saveResult(alertId, "failed", to, msg);
    } catch {
      /* database also down: nothing more we can do */
    }
    console.error(`[mail] alert #${alertId} failed:`, msg);
  }
}

function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
