import { Glass } from "./Glass";

export interface IvSuiteData {
  smile: { strike: number; call_iv?: number; put_iv?: number }[];
  term_structure: { exp: string; dte: number; iv: number }[];
  expected_move: {
    dte: number;
    atm_iv: number;
    move_pct: number;
    move_usd: number;
    sd1_lo: number;
    sd1_hi: number;
    sd2_lo: number;
    sd2_hi: number;
  };
}

interface Props {
  spot: number;
  expiry: string;
  dte: number;
  contractsScanned: number;
  suite: IvSuiteData;
}

export function IvSuitePanel({ spot, expiry, dte, contractsScanned, suite }: Props) {
  const { smile, term_structure: term, expected_move: em } = suite;

  // Smile SVG coordinates
  const sw = 440;
  const sh = 190;
  const sPadL = 38;
  const sPadR = 14;
  const sPadT = 16;
  const sPadB = 26;
  const allSIV = smile.flatMap((x) => [x.call_iv, x.put_iv]).filter((v): v is number => v != null);
  const sMinY = allSIV.length ? Math.floor(Math.min(...allSIV) - 2) : 40;
  const sMaxY = allSIV.length ? Math.ceil(Math.max(...allSIV) + 2) : 80;
  const sMinX = smile.length ? smile[0].strike : spot * 0.85;
  const sMaxX = smile.length ? smile[smile.length - 1].strike : spot * 1.15;
  const sxs = (k: number) => sPadL + ((k - sMinX) / (sMaxX - sMinX || 1)) * (sw - sPadL - sPadR);
  const sys = (v: number) => sPadT + (sh - sPadT - sPadB) * (1 - (v - sMinY) / (sMaxY - sMinY || 1));

  const callPts = smile.filter((x) => x.call_iv != null);
  const putPts = smile.filter((x) => x.put_iv != null);
  const callPath = callPts.map((x, i) => `${i === 0 ? "M" : "L"}${sxs(x.strike).toFixed(1)},${sys(x.call_iv!).toFixed(1)}`).join(" ");
  const putPath = putPts.map((x, i) => `${i === 0 ? "M" : "L"}${sxs(x.strike).toFixed(1)},${sys(x.put_iv!).toFixed(1)}`).join(" ");

  // Term Structure SVG coordinates
  const tMinX = term.length ? Math.min(...term.map((t) => t.dte)) : 0;
  const tMaxX = term.length ? Math.max(...term.map((t) => t.dte)) : 30;
  const tAllY = term.map((t) => t.iv);
  const tMinY = tAllY.length ? Math.floor(Math.min(...tAllY) - 4) : 40;
  const tMaxY = tAllY.length ? Math.ceil(Math.max(...tAllY) + 5) : 70;
  const txs = (d: number) => sPadL + ((d - tMinX) / (tMaxX - tMinX || 1)) * (sw - sPadL - sPadR);
  const tys = (v: number) => sPadT + (sh - sPadT - sPadB) * (1 - (v - tMinY) / (tMaxY - tMinY || 1));
  const termPath = term.map((t, i) => `${i === 0 ? "M" : "L"}${txs(t.dte).toFixed(1)},${tys(t.iv).toFixed(1)}`).join(" ");

  // Expected Move Gaussian Curve
  const ew = 680;
  const eh = 170;
  const sigmaUsd = Math.max(500, em.move_usd);
  const eMinX = spot - 3 * sigmaUsd;
  const eMaxX = spot + 3 * sigmaUsd;
  const exs = (p: number) => 28 + ((p - eMinX) / (eMaxX - eMinX || 1)) * (ew - 56);
  const eys = (d: number) => 16 + (eh - 42) * (1 - d / 0.42);
  const bellPts: { p: number; d: number }[] = [];
  for (let i = 0; i <= 72; i++) {
    const p = eMinX + ((eMaxX - eMinX) * i) / 72;
    const z = (p - spot) / sigmaUsd;
    const d = Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    bellPts.push({ p, d });
  }
  const bellPath = bellPts.map((pt, i) => `${i === 0 ? "M" : "L"}${exs(pt.p).toFixed(1)},${eys(pt.d).toFixed(1)}`).join(" ");
  const baseLineY = eys(0);

  return (
    <div className="flex flex-col gap-3">
      {/* Header KPIs */}
      <Glass className="p-3 sm:p-4" glow="none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-white">
              Live BTC IV Suite (Delta Exchange · {contractsScanned} contracts)
            </h3>
            <p className="text-[11px] text-slate-400">
              Spot <b className="text-white">${spot.toLocaleString()}</b> · Exp <b>{expiry}</b> ({dte} DTE) · ATM IV <b className="text-violet-300">{em.atm_iv}%</b>
            </p>
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-[11px]">
            <span className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-200">
              1 SD (68%): ${em.sd1_lo.toLocaleString()} – ${em.sd1_hi.toLocaleString()}
            </span>
            <span className="rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-2.5 py-1 text-cyan-200">
              2 SD (95%): ${em.sd2_lo.toLocaleString()} – ${em.sd2_hi.toLocaleString()}
            </span>
          </div>
        </div>
      </Glass>

      {/* Top 2 Charts: IV Smile + Term Structure */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Glass className="p-3" glow="none">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-display font-semibold text-white">1. Live IV Smile / Skew ({expiry})</span>
            <div className="flex items-center gap-3 text-[10.5px]">
              <span className="text-cyan-300">● Call IV</span>
              <span className="text-pink-300">● Put IV</span>
            </div>
          </div>
          <svg viewBox={`0 0 ${sw} ${sh}`} className="h-48 w-full rounded-xl border border-white/[0.06] bg-slate-950/90">
            {callPath && <path d={callPath} fill="none" stroke="#22d3ee" strokeWidth="2" />}
            {putPath && <path d={putPath} fill="none" stroke="#f472b6" strokeWidth="2" />}
            {spot >= sMinX && spot <= sMaxX && (
              <line x1={sxs(spot)} y1={sPadT} x2={sxs(spot)} y2={sh - sPadB} stroke="#10b981" strokeDasharray="3 3" strokeWidth="1.5" />
            )}
            <text x="6" y={sPadT + 8} fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{sMaxY}%</text>
            <text x="6" y={sh - sPadB} fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{sMinY}%</text>
            <text x={sPadL} y={sh - 8} fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{Math.round(sMinX / 1000)}k</text>
            <text x={sw - sPadR} y={sh - 8} textAnchor="end" fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{Math.round(sMaxX / 1000)}k</text>
          </svg>
        </Glass>

        <Glass className="p-3" glow="none">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-display font-semibold text-white">2. Live IV Term Structure</span>
            <span className="text-[10.5px] text-violet-300">Contango vs Backwardation</span>
          </div>
          <svg viewBox={`0 0 ${sw} ${sh}`} className="h-48 w-full rounded-xl border border-white/[0.06] bg-slate-950/90">
            {termPath && <path d={termPath} fill="none" stroke="#a78bfa" strokeWidth="2.5" />}
            {term.map((t) => (
              <g key={t.exp}>
                <circle cx={txs(t.dte)} cy={tys(t.iv)} r="4" fill="#a78bfa" stroke="#0f172a" strokeWidth="1.2" />
                <text x={txs(t.dte)} y={tys(t.iv) - 8} textAnchor="middle" fill="#e2e8f0" fontSize="8.5" fontFamily="JetBrains Mono">
                  {t.iv.toFixed(1)}%
                </text>
              </g>
            ))}
            <text x="6" y={sPadT + 8} fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{tMaxY}%</text>
            <text x="6" y={sh - sPadB} fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{tMinY}%</text>
            <text x={sPadL} y={sh - 8} fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{tMinX.toFixed(0)}d</text>
            <text x={sw - sPadR} y={sh - 8} textAnchor="end" fill="#94a3b8" fontSize="9.5" fontFamily="JetBrains Mono">{tMaxX.toFixed(0)}d</text>
          </svg>
        </Glass>
      </div>

      {/* Bottom: 7-Day Expected Move & SD Zones */}
      <Glass className="p-3" glow="none">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-display font-semibold text-white">
            3. 7-Day Expected Move &amp; SD Zones (±${em.move_usd.toLocaleString()} · ±{em.move_pct}%)
          </span>
          <span className="text-[11px] text-slate-400">Green = 1 SD (68%) · Cyan = 2 SD (95%)</span>
        </div>
        <svg viewBox={`0 0 ${ew} ${eh}`} className="h-44 w-full rounded-xl border border-white/[0.06] bg-slate-950/90">
          <defs>
            <clipPath id="clip1sd">
              <rect x={exs(em.sd1_lo)} y="0" width={Math.max(0, exs(em.sd1_hi) - exs(em.sd1_lo))} height={eh} />
            </clipPath>
            <clipPath id="clip2sd">
              <rect x={exs(em.sd2_lo)} y="0" width={Math.max(0, exs(em.sd2_hi) - exs(em.sd2_lo))} height={eh} />
            </clipPath>
          </defs>
          <path d={`${bellPath} L${exs(eMaxX)},${baseLineY} L${exs(eMinX)},${baseLineY} Z`} fill="rgba(56,189,248,0.18)" clipPath="url(#clip2sd)" />
          <path d={`${bellPath} L${exs(eMaxX)},${baseLineY} L${exs(eMinX)},${baseLineY} Z`} fill="rgba(16,185,129,0.28)" clipPath="url(#clip1sd)" />
          <path d={bellPath} fill="none" stroke="#f59e0b" strokeWidth="2.5" />
          <line x1={exs(spot)} y1="12" x2={exs(spot)} y2={baseLineY} stroke="#ffffff" strokeWidth="1.5" />
          <line x1={exs(em.sd1_lo)} y1="12" x2={exs(em.sd1_lo)} y2={baseLineY} stroke="#10b981" strokeDasharray="3 3" />
          <line x1={exs(em.sd1_hi)} y1="12" x2={exs(em.sd1_hi)} y2={baseLineY} stroke="#10b981" strokeDasharray="3 3" />
          <line x1={exs(em.sd2_lo)} y1="12" x2={exs(em.sd2_lo)} y2={baseLineY} stroke="#38bdf8" strokeDasharray="2 3" />
          <line x1={exs(em.sd2_hi)} y1="12" x2={exs(em.sd2_hi)} y2={baseLineY} stroke="#38bdf8" strokeDasharray="2 3" />
          <text x={exs(em.sd2_lo)} y={eh - 8} textAnchor="middle" fill="#38bdf8" fontSize="9.5" fontFamily="JetBrains Mono">${(em.sd2_lo / 1000).toFixed(1)}k</text>
          <text x={exs(em.sd1_lo)} y={eh - 8} textAnchor="middle" fill="#34d399" fontSize="9.5" fontFamily="JetBrains Mono">${(em.sd1_lo / 1000).toFixed(1)}k</text>
          <text x={exs(spot)} y={eh - 8} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontFamily="JetBrains Mono">${(spot / 1000).toFixed(1)}k</text>
          <text x={exs(em.sd1_hi)} y={eh - 8} textAnchor="middle" fill="#34d399" fontSize="9.5" fontFamily="JetBrains Mono">${(em.sd1_hi / 1000).toFixed(1)}k</text>
          <text x={exs(em.sd2_hi)} y={eh - 8} textAnchor="middle" fill="#38bdf8" fontSize="9.5" fontFamily="JetBrains Mono">${(em.sd2_hi / 1000).toFixed(1)}k</text>
        </svg>
      </Glass>
    </div>
  );
}
