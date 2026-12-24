import { useCallback, useMemo, useRef, useState } from "react";
import { Glass } from "./Glass";
import { usd } from "../lib/format";

export interface OptionLeg {
  side: string; // "SELL" | "BUY"
  type: string; // "C" | "P"
  strike: number;
}

interface Props {
  title: string;
  spot: number;
  iv: number;
  qty: number;
  creditUsd: number;
  maxLossUsd: number;
  dteLeft: number;
  legs: OptionLeg[];
}

function normCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * ax);
  const y = 1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function bsPrice(S: number, K: number, T: number, vol: number, type: string): number {
  if (T <= 1e-6 || vol <= 1e-6 || S <= 0 || K <= 0) {
    return type === "C" ? Math.max(0, S - K) : Math.max(0, K - S);
  }
  const sqt = Math.sqrt(T);
  const d1 = (Math.log(S / K) + 0.5 * vol * vol * T) / (vol * sqt);
  const d2 = d1 - vol * sqt;
  return type === "C" ? S * normCdf(d1) - K * normCdf(d2) : K * normCdf(-d2) - S * normCdf(-d1);
}

function bsGreeks(S: number, K: number, T: number, vol: number, type: string) {
  const tSafe = Math.max(T, 1e-4);
  const sqt = Math.sqrt(tSafe);
  const d1 = (Math.log(S / K) + 0.5 * vol * vol * tSafe) / (vol * sqt);
  const delta = type === "C" ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = normPdf(d1) / (S * vol * sqt);
  const theta = (-(S * normPdf(d1) * vol) / (2 * sqt)) / 365;
  const vega = (S * normPdf(d1) * sqt) / 100;
  return { delta, gamma, theta, vega };
}

const W = 680;
const H = 228;
const PAD_L = 50;
const PAD_R = 16;
const PAD_T = 14;
const PAD_B = 26;

export function OptionPayoffChart({ title, spot, iv, qty, creditUsd, maxLossUsd, dteLeft, legs }: Props) {
  const [subTab, setSubTab] = useState<"chart" | "pnl" | "greeks">("chart");
  const [targetPriceOverride, setTargetPriceOverride] = useState<number | null>(null);
  const [targetDteOverride, setTargetDteOverride] = useState<number | null>(null);
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const targetPrice = targetPriceOverride ?? Math.round(spot);
  const targetDte = targetDteOverride ?? Number(dteLeft.toFixed(2));

  const minP = Math.round(spot * 0.85);
  const maxP = Math.round(spot * 1.15);

  const evalPnlAt = useCallback(
    (price: number, dte: number): number => {
      const T = Math.max(0, dte) / 365;
      let closeCost = 0;
      for (const l of legs) {
        const p = bsPrice(price, l.strike, T, iv, l.type);
        closeCost += (l.side === "SELL" ? p : -p) * qty;
      }
      return creditUsd - closeCost;
    },
    [legs, iv, qty, creditUsd],
  );

  const { expiryPts, targetPts, minY, maxY, zeroY, xs, ys } = useMemo(() => {
    const steps = 80;
    const expArr: { p: number; v: number }[] = [];
    const tgtArr: { p: number; v: number }[] = [];
    for (let i = 0; i <= steps; i++) {
      const p = minP + ((maxP - minP) * i) / steps;
      expArr.push({ p, v: evalPnlAt(p, 0) });
      tgtArr.push({ p, v: evalPnlAt(p, targetDte) });
    }
    const allV = [...expArr.map((x) => x.v), ...tgtArr.map((x) => x.v), 0];
    const lo = Math.min(...allV);
    const hi = Math.max(...allV);
    const pad = Math.max(10, (hi - lo) * 0.12);
    const minY = lo - pad;
    const maxY = hi + pad;
    const plotW = W - PAD_L - PAD_R;
    const plotH = H - PAD_T - PAD_B;
    const xs = (p: number) => PAD_L + ((p - minP) / (maxP - minP || 1)) * plotW;
    const ys = (v: number) => PAD_T + plotH - ((v - minY) / (maxY - minY || 1)) * plotH;
    return { expiryPts: expArr, targetPts: tgtArr, minY, maxY, zeroY: ys(0), xs, ys };
  }, [minP, maxP, targetDte, evalPnlAt]);

  const projectedPnl = useMemo(() => evalPnlAt(targetPrice, targetDte), [evalPnlAt, targetPrice, targetDte]);
  const projectedPct = maxLossUsd > 0 ? (projectedPnl / maxLossUsd) * 100 : 0;

  const crPerBtc = qty > 0 ? creditUsd / qty : 0;
  const shortCall = legs.find((l) => l.side === "SELL" && l.type === "C")?.strike;
  const shortPut = legs.find((l) => l.side === "SELL" && l.type === "P")?.strike;
  const bePrices = [
    shortCall ? Math.round(shortCall + crPerBtc) : null,
    shortPut ? Math.round(shortPut - crPerBtc) : null,
  ].filter((x): x is number => x !== null);
  const breakevens = bePrices.map((x) => x.toLocaleString()).join(", ");
  const rr = maxLossUsd > 0 ? (creditUsd / maxLossUsd).toFixed(2) : "—";

  const expPath = expiryPts.map((pt, i) => `${i === 0 ? "M" : "L"}${xs(pt.p).toFixed(1)},${ys(pt.v).toFixed(1)}`).join(" ");
  const tgtPath = targetPts.map((pt, i) => `${i === 0 ? "M" : "L"}${xs(pt.p).toFixed(1)},${ys(pt.v).toFixed(1)}`).join(" ");
  const expArea = `${expPath} L${xs(maxP).toFixed(1)},${zeroY.toFixed(1)} L${xs(minP).toFixed(1)},${zeroY.toFixed(1)} Z`;

  const xTicks = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i <= 5; i++) {
      out.push(Math.round(minP + ((maxP - minP) * i) / 5));
    }
    return out;
  }, [minP, maxP]);

  const handleMove = (clientX: number) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(PAD_L, Math.min(W - PAD_R, relX));
    const ratio = (clamped - PAD_L) / (W - PAD_L - PAD_R);
    setHoverPrice(Math.round(minP + ratio * (maxP - minP)));
  };

  const hoverExp = hoverPrice !== null ? evalPnlAt(hoverPrice, 0) : 0;
  const hoverTgt = hoverPrice !== null ? evalPnlAt(hoverPrice, targetDte) : 0;

  const tableRows = useMemo(() => {
    const out: { price: number; exp: number; tgt: number }[] = [];
    for (let i = 0; i <= 10; i++) {
      const p = Math.round(minP + ((maxP - minP) * i) / 10);
      out.push({ price: p, exp: evalPnlAt(p, 0), tgt: evalPnlAt(p, targetDte) });
    }
    return out;
  }, [minP, maxP, targetDte, evalPnlAt]);

  const greeksRows = useMemo(() => {
    const T = Math.max(targetDte, 0.01) / 365;
    return legs.map((l) => {
      const sign = l.side === "SELL" ? -1 : 1;
      const g = bsGreeks(targetPrice, l.strike, T, iv, l.type);
      return {
        label: `${l.side} ${l.strike.toLocaleString()}${l.type}`,
        delta: g.delta * sign * qty,
        gamma: g.gamma * sign * qty,
        theta: g.theta * sign * qty,
        vega: g.vega * sign * qty,
      };
    });
  }, [legs, targetPrice, targetDte, iv, qty]);

  const netGreeks = useMemo(
    () =>
      greeksRows.reduce(
        (acc, r) => ({
          delta: acc.delta + r.delta,
          gamma: acc.gamma + r.gamma,
          theta: acc.theta + r.theta,
          vega: acc.vega + r.vega,
        }),
        { delta: 0, gamma: 0, theta: 0, vega: 0 },
      ),
    [greeksRows],
  );

  return (
    <Glass className="p-3 sm:p-4" glow="none">
      {/* Top Strategy PayOff Metrics */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
        <div>
          <h3 className="font-display text-sm font-semibold text-white">Strategy PayOff · {title}</h3>
          <p className="text-[11px] text-slate-400">Hover chart for exact P&amp;L · Drag sliders for Target Price &amp; Date ({qty} BTC)</p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-black/30 p-1 text-[11px]">
          {(["chart", "pnl", "greeks"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setSubTab(t)}
              className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                subTab === t ? "bg-amber-500/20 text-amber-200 border border-amber-400/40" : "text-slate-400 hover:text-white"
              }`}
            >
              {t === "chart" ? "PNL Chart" : t === "pnl" ? "PNL Table" : "Greeks Table"}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl border border-white/[0.07] bg-black/25 p-2.5 text-xs sm:grid-cols-4">
        <div>
          <div className="text-[10px] text-slate-400">Max Profit</div>
          <div className="num font-mono font-semibold text-emerald-300">{usd(creditUsd)}</div>
        </div>
        <div>
          <div className="text-[10px] text-slate-400">Max Loss</div>
          <div className="num font-mono font-semibold text-rose-300">-{usd(maxLossUsd)}</div>
        </div>
        <div>
          <div className="text-[10px] text-slate-400">Reward / Risk</div>
          <div className="num font-mono font-semibold text-white">{rr}x</div>
        </div>
        <div>
          <div className="text-[10px] text-slate-400">Breakeven</div>
          <div className="num font-mono font-semibold text-cyan-200">{breakevens || "—"}</div>
        </div>
      </div>

      {subTab === "chart" && (
        <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-emerald-400/80" /> On Expiry Date</span>
              <span className="flex items-center gap-1"><span className="h-0.5 w-3 bg-amber-400" /> On Target Date</span>
              <span className="flex items-center gap-1"><span className="h-2.5 w-0.5 bg-cyan-400" /> Breakeven</span>
            </div>
            <span className="num font-mono text-slate-200">Current Spot: <b>${spot.toLocaleString()}</b></span>
          </div>

          <div className="relative w-full overflow-hidden rounded-xl border border-white/[0.06] bg-slate-950/90 p-2">
            {hoverPrice !== null && (
              <div className="pointer-events-none absolute right-3 top-2.5 z-10 rounded-lg border border-white/15 bg-slate-900/95 px-2.5 py-1.5 font-mono text-[10.5px] shadow-lg">
                <div className="text-slate-300">BTC: <b className="text-white">${hoverPrice.toLocaleString()}</b></div>
                <div className={hoverTgt >= 0 ? "text-amber-300" : "text-rose-300"}>
                  Target Date: <b>{hoverTgt >= 0 ? "+" : ""}{usd(hoverTgt)}</b>
                </div>
                <div className={hoverExp >= 0 ? "text-emerald-300" : "text-rose-300"}>
                  Expiry: <b>{hoverExp >= 0 ? "+" : ""}{usd(hoverExp)}</b>
                </div>
              </div>
            )}
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              className="h-56 w-full cursor-crosshair touch-none"
              onMouseMove={(e) => handleMove(e.clientX)}
              onMouseLeave={() => setHoverPrice(null)}
              onTouchMove={(e) => e.touches[0] && handleMove(e.touches[0].clientX)}
              onTouchEnd={() => setHoverPrice(null)}
            >
              <defs>
                <clipPath id="clipAboveZero">
                  <rect x={PAD_L} y={PAD_T} width={W - PAD_L - PAD_R} height={Math.max(0, zeroY - PAD_T)} />
                </clipPath>
                <clipPath id="clipBelowZero">
                  <rect x={PAD_L} y={zeroY} width={W - PAD_L - PAD_R} height={Math.max(0, H - PAD_B - zeroY)} />
                </clipPath>
              </defs>

              {/* Horizontal grid + zero line */}
              <line x1={PAD_L} y1={zeroY} x2={W - PAD_R} y2={zeroY} stroke="rgba(255,255,255,0.22)" strokeDasharray="3 3" />

              {/* True split green/red expiry payoff shading */}
              <path d={expArea} fill="rgba(16,185,129,0.24)" clipPath="url(#clipAboveZero)" />
              <path d={expArea} fill="rgba(244,63,94,0.26)" clipPath="url(#clipBelowZero)" />
              <path d={expPath} fill="none" stroke="#10b981" strokeWidth="1.5" opacity="0.75" />

              {/* Breakeven vertical markers */}
              {bePrices.filter((b) => b >= minP && b <= maxP).map((b) => (
                <line key={b} x1={xs(b)} y1={PAD_T} x2={xs(b)} y2={H - PAD_B} stroke="#22d3ee" strokeDasharray="2 3" strokeWidth="1" opacity="0.7" />
              ))}

              {/* Target date smooth orange curve */}
              <path d={tgtPath} fill="none" stroke="#f59e0b" strokeWidth="2.5" />

              {/* Current spot vertical line */}
              <line x1={xs(spot)} y1={PAD_T} x2={xs(spot)} y2={H - PAD_B} stroke="#10b981" strokeWidth="1.5" />

              {/* Target price marker */}
              <line x1={xs(targetPrice)} y1={PAD_T} x2={xs(targetPrice)} y2={H - PAD_B} stroke="#f59e0b" strokeDasharray="4 3" strokeWidth="1.5" />
              <circle cx={xs(targetPrice)} cy={ys(projectedPnl)} r="4.5" fill="#f59e0b" stroke="#0f172a" strokeWidth="1.5" />

              {/* Hover crosshair */}
              {hoverPrice !== null && (
                <>
                  <line x1={xs(hoverPrice)} y1={PAD_T} x2={xs(hoverPrice)} y2={H - PAD_B} stroke="rgba(255,255,255,0.4)" strokeDasharray="2 2" />
                  <circle cx={xs(hoverPrice)} cy={ys(hoverTgt)} r="3.5" fill="#f59e0b" />
                  <circle cx={xs(hoverPrice)} cy={ys(hoverExp)} r="3" fill="#10b981" />
                </>
              )}

              {/* Y-axis labels */}
              <text x="4" y={PAD_T + 8} fill="#94a3b8" fontSize="10" fontFamily="JetBrains Mono">{usd(maxY, 0)}</text>
              <text x="4" y={Math.max(PAD_T + 20, Math.min(H - PAD_B - 6, zeroY + 3))} fill="#cbd5e1" fontSize="10" fontFamily="JetBrains Mono">$0</text>
              <text x="4" y={H - PAD_B - 2} fill="#94a3b8" fontSize="10" fontFamily="JetBrains Mono">{usd(minY, 0)}</text>

              {/* X-axis price ticks */}
              {xTicks.map((t) => (
                <text key={t} x={xs(t)} y={H - 8} textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="JetBrains Mono">
                  {Math.round(t / 100) / 10}k
                </text>
              ))}
            </svg>
          </div>

          <div className="mt-2.5 flex items-center justify-center">
            <span className={`num rounded-lg border px-3 py-1 font-mono text-xs font-semibold ${
              projectedPnl >= 0 ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300" : "border-rose-400/40 bg-rose-500/15 text-rose-300"
            }`}>
              Projected Profit (on Target Date): {projectedPnl >= 0 ? "+" : ""}{usd(projectedPnl)} ({projectedPct >= 0 ? "+" : ""}{projectedPct.toFixed(1)}%)
            </span>
          </div>

          {/* Interactive Sliders */}
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-white/[0.06] bg-black/25 p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">BTC Target Price</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTargetPriceOverride(null)}
                    className="text-[10.5px] text-amber-300 hover:text-amber-200"
                  >
                    ↺ Reset
                  </button>
                  <span className="num font-mono font-semibold text-white">${targetPrice.toLocaleString()}</span>
                </div>
              </div>
              <input
                type="range"
                min={minP}
                max={maxP}
                step={50}
                value={targetPrice}
                onChange={(e) => setTargetPriceOverride(Number(e.target.value))}
                className="mt-2 w-full accent-amber-500"
              />
            </div>

            <div className="rounded-xl border border-white/[0.06] bg-black/25 p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Target Date (DTE Left)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTargetDteOverride(null)}
                    className="text-[10.5px] text-amber-300 hover:text-amber-200"
                  >
                    ↺ Reset
                  </button>
                  <span className="num font-mono font-semibold text-white">
                    {targetDte <= 0.05 ? "Expiry (0d)" : `${targetDte.toFixed(2)}d left`}
                  </span>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0.5, Number(dteLeft.toFixed(2)))}
                step={0.05}
                value={targetDte}
                onChange={(e) => setTargetDteOverride(Number(e.target.value))}
                className="mt-2 w-full accent-amber-500"
              />
            </div>
          </div>
        </>
      )}

      {subTab === "pnl" && (
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-slate-400">
                <th className="py-1.5">BTC Price</th>
                <th className="py-1.5 text-right">Target Date P&amp;L</th>
                <th className="py-1.5 text-right">Expiry P&amp;L</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((r) => (
                <tr key={r.price} className="border-b border-white/[0.04]">
                  <td className="num py-1.5 text-white">${r.price.toLocaleString()}</td>
                  <td className={`num py-1.5 text-right ${r.tgt >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                    {r.tgt >= 0 ? "+" : ""}{usd(r.tgt)}
                  </td>
                  <td className={`num py-1.5 text-right ${r.exp >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                    {r.exp >= 0 ? "+" : ""}{usd(r.exp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "greeks" && (
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-slate-400">
                <th className="py-1.5">Leg</th>
                <th className="py-1.5 text-right">Delta</th>
                <th className="py-1.5 text-right">Gamma</th>
                <th className="py-1.5 text-right">Theta/d</th>
                <th className="py-1.5 text-right">Vega</th>
              </tr>
            </thead>
            <tbody>
              {greeksRows.map((g) => (
                <tr key={g.label} className="border-b border-white/[0.04]">
                  <td className="py-1.5 text-slate-200">{g.label}</td>
                  <td className="num py-1.5 text-right text-cyan-200">{g.delta.toFixed(4)}</td>
                  <td className="num py-1.5 text-right text-slate-300">{g.gamma.toFixed(6)}</td>
                  <td className="num py-1.5 text-right text-emerald-300">{g.theta.toFixed(2)}</td>
                  <td className="num py-1.5 text-right text-violet-200">{g.vega.toFixed(2)}</td>
                </tr>
              ))}
              <tr className="border-t border-white/15 bg-white/[0.03] font-semibold">
                <td className="py-1.5 text-white">Net Portfolio</td>
                <td className="num py-1.5 text-right text-cyan-300">{netGreeks.delta.toFixed(4)}</td>
                <td className="num py-1.5 text-right text-slate-200">{netGreeks.gamma.toFixed(6)}</td>
                <td className="num py-1.5 text-right text-emerald-300">{netGreeks.theta.toFixed(2)}</td>
                <td className="num py-1.5 text-right text-violet-300">{netGreeks.vega.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </Glass>
  );
}
