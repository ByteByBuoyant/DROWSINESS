import { pool, dbError } from "@/lib/db";
import type { RowDataPacket } from "mysql2";

export const dynamic = "force-dynamic";

/** GET /api/alerts/:id : email result of one alert (the page polls this after an alert) */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const alertId = Number(id);
  if (!Number.isInteger(alertId) || alertId <= 0) {
    return Response.json({ error: "Bad alert id" }, { status: 400 });
  }
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT alert_id, email_status, email_to, emailed_at, email_error FROM alert_log WHERE alert_id = ?",
      [alertId]
    );
    if (!rows[0]) return Response.json({ error: "Unknown alert" }, { status: 404 });
    const r = rows[0];
    return Response.json({
      alertId: r.alert_id,
      emailStatus: r.email_status,
      emailTo: r.email_to,
      emailedAt: r.emailed_at,
      emailError: r.email_error,
    });
  } catch (err) {
    return dbError(err);
  }
}
