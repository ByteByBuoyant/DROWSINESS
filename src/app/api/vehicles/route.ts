import { pool, dbError } from "@/lib/db";
import type { RowDataPacket } from "mysql2";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT vehicle_id AS id, reg_no AS regNo, model, owner_email AS ownerEmail FROM vehicle ORDER BY reg_no"
    );
    return Response.json(rows);
  } catch (err) {
    return dbError(err);
  }
}
