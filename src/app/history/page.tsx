import Link from "next/link";
import { pool } from "@/lib/db";
import type { RowDataPacket } from "mysql2";
import { HourlyChart, DriverBars, SplitDonut } from "@/components/HistoryCharts";

// Always read fresh data from MySQL, never at build time.
export const dynamic = "force-dynamic";

export const metadata = { title: "Session History | Driver Alert AI" };

export default async function HistoryPage() {
  let sessions: RowDataPacket[] = [];
  let risk: RowDataPacket[] = [];
  let hourly: RowDataPacket[] = [];
  let alerts: RowDataPacket[] = [];
  let failed = false;

  try {
    [[sessions], [risk], [hourly], [alerts]] = await Promise.all([
      pool.query<RowDataPacket[]>(
        "SELECT * FROM v_session_summary ORDER BY started_at DESC LIMIT 50"
      ),
      pool.query<RowDataPacket[]>(
        "SELECT * FROM v_driver_risk ORDER BY drowsy_per_hour DESC"
      ),
      pool.query<RowDataPacket[]>(
        "SELECT * FROM v_hourly_alerts ORDER BY hour_of_day"
      ),
      pool.query<RowDataPacket[]>(
        "SELECT * FROM v_alert_summary ORDER BY raised_at DESC LIMIT 20"
      ),
    ]);
  } catch {
    failed = true;
  }

  const riskColor: Record<string, string> = {
    HIGH: "bg-red-500/15 text-red-400",
    MEDIUM: "bg-amber-500/15 text-amber-400",
    LOW: "bg-emerald-500/15 text-emerald-400",
  };

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold text-white">Session History</h1>
        <Link href="/" className="text-sm text-emerald-400 hover:underline">
          Back to monitor
        </Link>
      </div>

      {failed ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-3 text-sm text-amber-300">
          Could not read from MySQL. Check the DB_* values in .env.local and
          that the server is running.
        </div>
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-widest text-white/50">
              Charts (views v_hourly_alerts and v_driver_risk)
            </h2>
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2">
                <HourlyChart rows={hourly as never} />
              </div>
              <SplitDonut
                drowsy={risk.reduce((a, r) => a + Number(r.drowsy_total), 0)}
                yawning={risk.reduce((a, r) => a + Number(r.yawn_total), 0)}
              />
              <div className="lg:col-span-3">
                <DriverBars rows={risk as never} />
              </div>
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-widest text-white/50">
              Owner alerts and emails (view v_alert_summary)
            </h2>
            <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/5">
              <table className="w-full text-left text-sm text-white/80">
                <thead className="text-xs uppercase text-white/40">
                  <tr>
                    <th className="px-4 py-3">Alert</th>
                    <th className="px-4 py-3">Driver</th>
                    <th className="px-4 py-3">Vehicle</th>
                    <th className="px-4 py-3">Events</th>
                    <th className="px-4 py-3">Within</th>
                    <th className="px-4 py-3">Raised at</th>
                    <th className="px-4 py-3">Email</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-3 text-white/40">
                        No high-risk alerts yet.
                      </td>
                    </tr>
                  )}
                  {alerts.map((a) => (
                    <tr key={a.alert_id} className="border-t border-white/5">
                      <td className="px-4 py-2">{a.alert_id}</td>
                      <td className="px-4 py-2">{a.full_name}</td>
                      <td className="px-4 py-2">{a.reg_no ?? "-"}</td>
                      <td className="px-4 py-2">{a.event_count}</td>
                      <td className="px-4 py-2">{a.window_minutes} min</td>
                      <td className="px-4 py-2">{String(a.raised_at).slice(0, 19)}</td>
                      <td className="px-4 py-2" title={a.email_error ?? ""}>
                        <span
                          className={
                            a.email_status === "sent"
                              ? "text-emerald-400"
                              : a.email_status === "failed"
                              ? "text-red-400"
                              : "text-white/50"
                          }
                        >
                          {a.email_status}
                        </span>
                        {a.email_to ? ` to ${a.email_to}` : ""}
                        {a.email_status !== "sent" && a.email_error ? (
                          <span className="block text-xs text-white/40">{a.email_error}</span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-widest text-white/50">
              Driver risk (view v_driver_risk)
            </h2>
            <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/5">
              <table className="w-full text-left text-sm text-white/80">
                <thead className="text-xs uppercase text-white/40">
                  <tr>
                    <th className="px-4 py-3">Driver</th>
                    <th className="px-4 py-3">Sessions</th>
                    <th className="px-4 py-3">Hours</th>
                    <th className="px-4 py-3">Drowsy</th>
                    <th className="px-4 py-3">Yawns</th>
                    <th className="px-4 py-3">Drowsy / hour</th>
                    <th className="px-4 py-3">Risk</th>
                  </tr>
                </thead>
                <tbody>
                  {risk.map((r) => (
                    <tr key={r.driver_id} className="border-t border-white/5">
                      <td className="px-4 py-2">{r.full_name}</td>
                      <td className="px-4 py-2">{r.sessions}</td>
                      <td className="px-4 py-2">{r.hours_driven}</td>
                      <td className="px-4 py-2">{r.drowsy_total}</td>
                      <td className="px-4 py-2">{r.yawn_total}</td>
                      <td className="px-4 py-2">{r.drowsy_per_hour ?? "-"}</td>
                      <td className="px-4 py-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            riskColor[r.risk_level] ?? ""
                          }`}
                        >
                          {r.risk_level}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-widest text-white/50">
              Latest sessions (view v_session_summary)
            </h2>
            <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/5">
              <table className="w-full text-left text-sm text-white/80">
                <thead className="text-xs uppercase text-white/40">
                  <tr>
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Driver</th>
                    <th className="px-4 py-3">Vehicle</th>
                    <th className="px-4 py-3">Started</th>
                    <th className="px-4 py-3">Minutes</th>
                    <th className="px-4 py-3">Drowsy</th>
                    <th className="px-4 py-3">Yawns</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.session_id} className="border-t border-white/5">
                      <td className="px-4 py-2">{s.session_id}</td>
                      <td className="px-4 py-2">{s.full_name}</td>
                      <td className="px-4 py-2">{s.reg_no ?? "-"}</td>
                      <td className="px-4 py-2">
                        {String(s.started_at).slice(0, 19)}
                      </td>
                      <td className="px-4 py-2">
                        {s.ended_at ? s.duration_min : "running"}
                      </td>
                      <td className="px-4 py-2">{s.drowsy_count}</td>
                      <td className="px-4 py-2">{s.yawn_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
