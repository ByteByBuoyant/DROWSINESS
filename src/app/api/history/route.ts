import { pool, dbError } from "@/lib/db";
import type { RowDataPacket } from "mysql2";

export const dynamic = "force-dynamic";

/** GET /api/history : sessions, driver risk, alerts per hour and manager alerts */
export async function GET() {
  try {
    const [sessions] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM v_session_summary ORDER BY started_at DESC LIMIT 50"
    );
    const [risk] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM v_driver_risk ORDER BY drowsy_per_hour DESC"
    );
    const [hourly] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM v_hourly_alerts ORDER BY hour_of_day"
    );
    const [alerts] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM v_alert_summary ORDER BY raised_at DESC LIMIT 20"
    );
    return Response.json({ sessions, risk, hourly, alerts });
  } catch (err) {
    return dbError(err);
  }
}
