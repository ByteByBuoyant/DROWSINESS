// Server-rendered SVG charts for the history page. No chart library needed.

const DROWSY = "#f87171"; // red-400
const YAWN = "#60a5fa"; // blue-400
const MUTED = "rgba(255,255,255,0.5)";
const GRID = "rgba(255,255,255,0.08)";

export interface HourRow {
  hour_of_day: number;
  drowsy: number;
  yawning: number;
}
export interface RiskRow {
  driver_id: number;
  full_name: string;
  drowsy_total: number;
  yawn_total: number;
}

function Legend() {
  return (
    <div className="flex gap-4 text-xs text-white/60">
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: DROWSY }} />
        Drowsy
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: YAWN }} />
        Yawning
      </span>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-white/80">{title}</h3>
        <Legend />
      </div>
      {children}
    </div>
  );
}

/** Alerts per hour of the day, stacked drowsy + yawning (view v_hourly_alerts) */
export function HourlyChart({ rows }: { rows: HourRow[] }) {
  const byHour = new Map(rows.map((r) => [Number(r.hour_of_day), r]));
  const totals = Array.from({ length: 24 }, (_, h) => {
    const r = byHour.get(h);
    return { h, d: Number(r?.drowsy ?? 0), y: Number(r?.yawning ?? 0) };
  });
  const maxVal = Math.max(1, ...totals.map((t) => t.d + t.y));
  const top = Math.ceil(maxVal / 2) * 2 || 2;
  const W = 640, H = 220, L = 34, R = 8, T = 10, B = 28;
  const bw = (W - L - R) / 24;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const ticks = [0, top / 2, top];
  return (
    <Card title="Alerts by hour of day">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Stacked bar chart of drowsy and yawning alerts for each hour of the day">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="12" fill={MUTED}>{t}</text>
          </g>
        ))}
        {totals.map(({ h, d, y: yw }) => {
          const x = L + h * bw + 3;
          const w = bw - 6;
          return (
            <g key={h}>
              <title>{`${String(h).padStart(2, "0")}:00  drowsy ${d}, yawning ${yw}`}</title>
              {yw > 0 && <rect x={x} y={y(d + yw)} width={w} height={y(d) - y(d + yw)} fill={YAWN} rx="2" />}
              {d > 0 && <rect x={x} y={y(d)} width={w} height={y(0) - y(d)} fill={DROWSY} rx="2" />}
              {h % 3 === 0 && (
                <text x={x + w / 2} y={H - 8} textAnchor="middle" fontSize="12" fill={MUTED}>
                  {String(h).padStart(2, "0")}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </Card>
  );
}

/** Drowsy and yawning totals for each driver (view v_driver_risk) */
export function DriverBars({ rows }: { rows: RiskRow[] }) {
  const data = rows.map((r) => ({ name: r.full_name, d: Number(r.drowsy_total), y: Number(r.yawn_total) }));
  const max = Math.max(1, ...data.map((r) => r.d + r.y));
  const rowH = 34, W = 640, L = 130, R = 40;
  const H = Math.max(rowH * data.length + 10, 60);
  const sx = (v: number) => (v / max) * (W - L - R);
  return (
    <Card title="Alerts per driver">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Horizontal stacked bars of drowsy and yawning alerts per driver">
        {data.map((r, i) => {
          const yy = 6 + i * rowH;
          return (
            <g key={r.name}>
              <title>{`${r.name}: drowsy ${r.d}, yawning ${r.y}`}</title>
              <text x={L - 10} y={yy + 17} textAnchor="end" fontSize="13" fill="rgba(255,255,255,0.75)">{r.name}</text>
              <rect x={L} y={yy} width={sx(r.d)} height={22} fill={DROWSY} rx="3" />
              <rect x={L + sx(r.d)} y={yy} width={sx(r.y)} height={22} fill={YAWN} rx="3" />
              <text x={L + sx(r.d + r.y) + 8} y={yy + 17} fontSize="13" fill={MUTED}>{r.d + r.y}</text>
            </g>
          );
        })}
      </svg>
    </Card>
  );
}

/** Share of drowsy vs yawning events (all drivers) */
export function SplitDonut({ drowsy, yawning }: { drowsy: number; yawning: number }) {
  const total = drowsy + yawning;
  const r = 52, c = 2 * Math.PI * r;
  const dLen = total ? (drowsy / total) * c : 0;
  return (
    <Card title="Drowsy vs yawning">
      <div className="flex items-center justify-center gap-6">
        <svg viewBox="0 0 140 140" className="w-36" role="img" aria-label={`Drowsy ${drowsy} of ${total} alerts, yawning ${yawning}`}>
          <g transform="rotate(-90 70 70)">
            <circle cx="70" cy="70" r={r} fill="none" stroke={YAWN} strokeWidth="18" />
            {dLen > 0 && (
              <circle cx="70" cy="70" r={r} fill="none" stroke={DROWSY} strokeWidth="18" strokeDasharray={`${dLen} ${c - dLen}`} />
            )}
          </g>
          <text x="70" y="68" textAnchor="middle" fontSize="26" fontWeight="700" fill="white">{total}</text>
          <text x="70" y="88" textAnchor="middle" fontSize="11" fill={MUTED}>alerts</text>
        </svg>
        <div className="space-y-1 text-sm text-white/80">
          <div><span style={{ color: DROWSY }}>Drowsy</span> {drowsy} ({total ? Math.round((drowsy / total) * 100) : 0}%)</div>
          <div><span style={{ color: YAWN }}>Yawning</span> {yawning} ({total ? Math.round((yawning / total) * 100) : 0}%)</div>
        </div>
      </div>
    </Card>
  );
}
