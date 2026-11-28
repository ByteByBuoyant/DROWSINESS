import { pool, dbError } from "@/lib/db";
import type { RowDataPacket, ResultSetHeader } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

export const dynamic = "force-dynamic";

/**
 * POST /api/sessions
 * Called when the driver presses "Start Monitoring".
 * Body: { driverId, vehicleId?, thresholds: { earThreshold, marThreshold,
 *         drowsyDuration, yawnDuration } }
 * Returns: { sessionId }
 */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const driverId = Number(b?.driverId);
  const vehicleId = b?.vehicleId ? Number(b.vehicleId) : null;
  const t = b?.thresholds;
  if (!Number.isInteger(driverId) || driverId < 1 || !t) {
    return Response.json(
      { error: "driverId and thresholds are required" },
      { status: 400 }
    );
  }
  // round to the precision of the DECIMAL columns
  const ear = Number(Number(t.earThreshold).toFixed(3));
  const mar = Number(Number(t.marThreshold).toFixed(3));
  const drowsy = Number(Number(t.drowsyDuration).toFixed(1));
  const yawn = Number(Number(t.yawnDuration).toFixed(1));

  let conn: PoolConnection;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    return dbError(err);
  }

  try {
    await conn.beginTransaction();

    // 0. MUTEX: lock this driver's row until COMMIT.
    //    Two "Start" requests for the same driver (double click, two tabs) used
    //    to run steps 1-3 at the same time. Then one request could close the
    //    other's brand-new session with an ended_at earlier than its started_at,
    //    and fail with a CHECK error (a race condition). With the row lock the
    //    second request waits here until the first one has committed, so the
    //    critical section below runs for one request at a time.
    //    DEMO_DISABLE_LOCKS=1 in .env.local turns the lock off to show the bug.
    if (process.env.DEMO_DISABLE_LOCKS !== "1") {
      const [drv] = await conn.execute<RowDataPacket[]>(
        "SELECT driver_id FROM driver WHERE driver_id = ? FOR UPDATE",
        [driverId]
      );
      if (drv.length === 0) {
        await conn.rollback();
        return Response.json({ error: "Unknown driver" }, { status: 404 });
      }
    }

    // 1. close a session left open by an earlier crash / closed tab
    await conn.execute(
      "UPDATE monitoring_session SET ended_at = CURRENT_TIMESTAMP(3) " +
        "WHERE driver_id = ? AND ended_at IS NULL",
      [driverId]
    );

    // 2. reuse the threshold profile if this driver already has the same values
    const [found] = await conn.execute<RowDataPacket[]>(
      "SELECT profile_id FROM threshold_profile WHERE driver_id = ? " +
        "AND ear_threshold = ? AND mar_threshold = ? " +
        "AND drowsy_duration = ? AND yawn_duration = ?",
      [driverId, ear, mar, drowsy, yawn]
    );
    let profileId: number;
    if (found.length > 0) {
      profileId = found[0].profile_id;
    } else {
      const [ins] = await conn.execute<ResultSetHeader>(
        "INSERT INTO threshold_profile (driver_id, ear_threshold, mar_threshold, " +
          "drowsy_duration, yawn_duration) VALUES (?, ?, ?, ?, ?)",
        [driverId, ear, mar, drowsy, yawn]
      );
      profileId = ins.insertId;
    }

    // 3. open the new session
    const [sess] = await conn.execute<ResultSetHeader>(
      "INSERT INTO monitoring_session (driver_id, vehicle_id, profile_id) VALUES (?, ?, ?)",
      [driverId, vehicleId, profileId]
    );

    await conn.commit();
    return Response.json({ sessionId: sess.insertId }, { status: 201 });
  } catch (err) {
    await conn.rollback();
    return dbError(err);
  } finally {
    conn.release();
  }
}
