import { pool, dbError } from "@/lib/db";
import type { RowDataPacket } from "mysql2";

export const dynamic = "force-dynamic";

/**
 * GET /api/drivers/:id/thresholds
 * The thresholds this driver used in their latest session. If they have a
 * profile but no session yet, the newest profile. Otherwise { thresholds: null }
 * and the app keeps its defaults.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const driverId = Number(id);
  if (!Number.isInteger(driverId) || driverId < 1) {
    return Response.json({ error: "Invalid driver id" }, { status: 400 });
  }
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT p.ear_threshold AS earThreshold, p.mar_threshold AS marThreshold,
              p.drowsy_duration AS drowsyDuration, p.yawn_duration AS yawnDuration
         FROM threshold_profile p
         LEFT JOIN monitoring_session s ON s.profile_id = p.profile_id
        WHERE p.driver_id = ?
        ORDER BY s.started_at DESC, p.profile_id DESC
        LIMIT 1`,
      [driverId]
    );
    return Response.json({ thresholds: rows[0] ?? null });
  } catch (err) {
    return dbError(err);
  }
}
