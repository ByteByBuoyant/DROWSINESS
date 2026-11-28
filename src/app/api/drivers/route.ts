import { pool, dbError } from "@/lib/db";
import type { RowDataPacket, ResultSetHeader } from "mysql2";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT driver_id AS id, full_name AS name FROM driver ORDER BY full_name"
    );
    return Response.json(rows);
  } catch (err) {
    return dbError(err);
  }
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const name = String(b?.fullName ?? "").trim();
  const licenseNo = String(b?.licenseNo ?? "").trim();
  const phone = b?.phone ? String(b.phone).trim() : null;
  if (!name || !licenseNo) {
    return Response.json(
      { error: "fullName and licenseNo are required" },
      { status: 400 }
    );
  }
  try {
    const [res] = await pool.execute<ResultSetHeader>(
      "INSERT INTO driver (full_name, phone, license_no) VALUES (?, ?, ?)",
      [name, phone, licenseNo]
    );
    return Response.json({ id: res.insertId, name }, { status: 201 });
  } catch (err) {
    return dbError(err);
  }
}
