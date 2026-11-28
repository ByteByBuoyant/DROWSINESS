import { pool, dbError } from "@/lib/db";
import type { RowDataPacket } from "mysql2";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/sessions/:id
 * Called when the driver presses "Stop Monitoring". Runs sp_end_session.
 */
export async function PATCH(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionId = Number(id);
  if (!Number.isInteger(sessionId) || sessionId < 1) {
    return Response.json({ error: "Invalid session id" }, { status: 400 });
  }
  try {
    const [res] = await pool.query<RowDataPacket[][]>(
      "CALL sp_end_session(?)",
      [sessionId]
    );
    const closed = Number(res[0]?.[0]?.closed ?? 0) === 1;
    return Response.json({ sessionId, closed });
  } catch (err) {
    return dbError(err);
  }
}
