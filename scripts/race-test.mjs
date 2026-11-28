// OS demo 1: race condition on "Start Monitoring"
//
// Sends N "Start Monitoring" requests for the SAME driver at the same moment,
// like a double click or two open tabs. Then it checks the database.
//
//   npm run dev                       (in another terminal)
//   node scripts/race-test.mjs        (default: 8 requests, 5 rounds)
//   node scripts/race-test.mjs 2 10   (2 requests = a double click, 10 rounds)
//
// To see the bug, put DEMO_DISABLE_LOCKS=1 in .env.local and restart npm run dev.
// To see the fix, remove that line (or set it to 0) and restart.

import fs from "node:fs";
import mysql from "mysql2/promise";

const N = Number(process.argv[2] || 8);
const ROUNDS = Number(process.argv[3] || 5);
const BASE = process.env.APP_URL || "http://localhost:3000";

// read DB settings from .env.local (same file the app uses)
const env = {};
if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
}
const db = await mysql.createConnection({
  host: env.DB_HOST || "localhost",
  port: Number(env.DB_PORT || 3306),
  user: env.DB_USER || "drowsy_app",
  password: env.DB_PASSWORD || "",
  database: env.DB_NAME || "drowsiness_db",
});

const [drivers] = await db.query("SELECT driver_id, full_name FROM driver ORDER BY driver_id LIMIT 1");
if (!drivers.length) throw new Error("No driver in the database. Run db/seed.sql first.");
const driver = drivers[0];

console.log(`\nRace test: ${N} x "Start Monitoring" at the same time, driver "${driver.full_name}", ${ROUNDS} rounds`);
console.log(`App: ${BASE}   Locks: ${env.DEMO_DISABLE_LOCKS === "1" ? "OFF (DEMO_DISABLE_LOCKS=1)" : "ON"}\n`);

let totalOk = 0, totalFail = 0;
const errors = {};
for (let round = 1; round <= ROUNDS; round++) {
  // new threshold values every round, so a new threshold_profile row is needed too
  const ear = Number((0.15 + Math.random() * 0.1).toFixed(3));
  const body = JSON.stringify({
    driverId: driver.driver_id,
    vehicleId: null,
    thresholds: { earThreshold: ear, marThreshold: 0.6, drowsyDuration: 2, yawnDuration: 1.5 },
  });
  const results = await Promise.all(
    Array.from({ length: N }, () =>
      fetch(`${BASE}/api/sessions`, { method: "POST", headers: { "Content-Type": "application/json" }, body })
        .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }))
        .catch((e) => ({ status: 0, body: { error: e.message } }))
    )
  );
  const ok = results.filter((r) => r.status === 201).length;
  const failed = results.filter((r) => r.status !== 201);
  totalOk += ok;
  totalFail += failed.length;
  for (const f of failed) {
    const key = `${f.status} ${f.body.error || ""}`.slice(0, 110);
    errors[key] = (errors[key] || 0) + 1;
  }
  const [open] = await db.query(
    "SELECT COUNT(*) AS n FROM monitoring_session WHERE driver_id = ? AND ended_at IS NULL",
    [driver.driver_id]
  );
  console.log(
    `Round ${round}: ${ok} started, ${failed.length} failed, open sessions for this driver = ${open[0].n}`
  );
}

console.log(`\nTotal: ${totalOk} succeeded, ${totalFail} failed`);
if (totalFail) {
  console.log("Errors seen:");
  for (const [k, v] of Object.entries(errors)) console.log(`  ${v} x ${k}`);
  console.log("\nThese failures come from a race condition: two requests ran the critical section at the same time.");
} else {
  console.log("No failures: the per-driver lock (SELECT ... FOR UPDATE) made the requests take turns.");
}

// close the test session again
await db.query(
  "UPDATE monitoring_session SET ended_at = CURRENT_TIMESTAMP(3) WHERE driver_id = ? AND ended_at IS NULL",
  [driver.driver_id]
);
await db.end();
