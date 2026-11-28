import mysql from "mysql2/promise";

// One connection pool shared by all API routes.
// In dev, Next reloads modules often, so the pool is kept on globalThis.
const globalForDb = globalThis as unknown as { pool?: mysql.Pool };

export const pool: mysql.Pool =
  globalForDb.pool ??
  mysql.createPool({
    host: process.env.DB_HOST ?? "localhost",
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? "drowsy_app",
    password: process.env.DB_PASSWORD ?? "",
    database: process.env.DB_NAME ?? "drowsiness_db",
    ssl:
      process.env.DB_SSL === "true" ||
      (process.env.DB_HOST && process.env.DB_HOST !== "localhost")
        ? { rejectUnauthorized: false }
        : undefined,
    waitForConnections: true,
    connectionLimit: 5,
    connectTimeout: 10000,
    enableKeepAlive: true,
    decimalNumbers: true, // DECIMAL columns come back as numbers, not strings
    dateStrings: true, // DATETIME columns come back as plain strings
  });

globalForDb.pool = pool;

/** Standard JSON error for a failed DB call. */
export function dbError(err: unknown) {
  const e = err as { code?: string; sqlMessage?: string; message?: string };
  // 45000 = our trigger, 1452 = bad foreign key, 1062 = duplicate,
  // 3819 = CHECK failed, 1213 = deadlock, 1205 = lock wait timeout
  const status =
    e.code === "ER_SIGNAL_EXCEPTION" || e.code === "ER_NO_REFERENCED_ROW_2"
      ? 409
      : e.code === "ER_DUP_ENTRY" || e.code === "ER_CHECK_CONSTRAINT_VIOLATED"
      ? 409
      : e.code === "ER_LOCK_DEADLOCK" || e.code === "ER_LOCK_WAIT_TIMEOUT"
      ? 503
      : e.code === "ECONNREFUSED" || e.code === "ER_ACCESS_DENIED_ERROR"
      ? 503
      : 500;
  return Response.json(
    { error: e.sqlMessage ?? e.message ?? "Database error", code: e.code },
    { status }
  );
}
