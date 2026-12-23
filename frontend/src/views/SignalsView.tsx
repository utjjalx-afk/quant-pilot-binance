import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
import { Glass } from "../components/Glass";
import { api, post } from "../lib/api";
import { dateTime, px, usd } from "../lib/format";
import type { JournalRow, PaperPosition } from "../lib/types";

interface ClosedTrade {
  id: string;
  signal_id: string | null;
  instrument: string;
  direction: "LONG" | "SHORT";
  entry: number;
  exit: number | null;
  pnl: number | null;
  closed_at: number | null;
  reason: string | null;
}

const isPaper = (p: unknown): p is PaperPosition => typeof p === "object" && p !== null && "entry_price" in p;

function LivePositions() {
  const positions = useStore((s) => s.positions).filter(isPaper);
  const candles = useStore((s) => s.candles);
  const totalRunningPnl = positions.reduce((sum, p) => sum + (p.unrealized_pnl ?? 0) + (p.realized_pnl ?? 0), 0);

  const close = async (id: string) => {
    await post(`/api/paper/close/${id}`);
  };

  return (
    <Glass
      className="p-3 sm:p-4"
      title="Running Positions (Real-Time P&L)"
      right={
        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-400">{positions.length} open</span>
          {positions.length > 0 && (
            <span className={`num rounded px-2 py-0.5 font-semibold ${totalRunningPnl >= 0 ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>
              {totalRunningPnl >= 0 ? "+" : ""}{usd(totalRunningPnl)}
            </span>
          )}
        </div>
      }
    >
      {!positions.length && (
        <p className="py-5 text-center text-xs text-slate-500">No open positions right now. Approved signals appear here live.</p>
      )}
      <div className="mt-2 space-y-2">
        {positions.map((p) => {
          const liveC = candles[p.instrument]?.[candles[p.instrument]!.length - 1];
          const livePx = liveC?.close;
          const upnl = p.unrealized_pnl ?? 0;
          const rpnl = p.realized_pnl ?? 0;
          const totalPnl = upnl + rpnl;
          return (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/30 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`chip ${p.direction === "LONG" ? "border-profit/50 text-emerald-300" : "border-loss/50 text-rose-300"}`}>
                    {p.direction}
                  </span>
                  <span className="font-display text-sm font-semibold text-white">
                    {p.instrument === "BTCUSD" ? "BTCUSDT" : "PAXGUSDT"}
                  </span>
                  <span className="num text-xs text-slate-400">{p.volume} lots</span>
                  {p.tp1_hit && <span className="chip border-profit/40 text-[9px] text-emerald-300">TP1 ✓</span>}
                  {p.breakeven && <span className="chip border-cyan-neon/40 text-[9px] text-cyan-200">BE</span>}
                </div>
                <div className="num mt-1 text-[11px] text-slate-400">
                  Entry {px(p.entry_price)} {livePx ? `· Now ${px(livePx)}` : ""} · SL {px(p.stop_loss)} · TP1 {px(p.take_profit_1)}
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className={`num text-sm font-bold ${totalPnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                    {totalPnl >= 0 ? "+" : ""}{usd(totalPnl)}
                  </div>
                  <div className="num text-[10px] text-slate-400">
                    Unrl {upnl >= 0 ? "+" : ""}{usd(upnl)}
                  </div>
                </div>
                <button onClick={() => void close(p.id)} className="btn-danger px-2.5 py-1.5 text-xs">
                  Close
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Glass>
  );
}

function SignalFeed() {
  const [decisions, setDecisions] = useState<JournalRow[]>([]);
  const [tradesBySig, setTradesBySig] = useState<Record<string, ClosedTrade>>({});
  const cycles = useStore((s) => s.lastCycle);
  const positions = useStore((s) => s.positions).filter(isPaper);

  useEffect(() => {
    let active = true;
    const load = () => {
      api<{ decisions: JournalRow[]; trades: ClosedTrade[] }>("/api/journal?limit=40")
        .then((d) => {
          if (!active) return;
          setDecisions(d.decisions || []);
          const map: Record<string, ClosedTrade> = {};
          (d.trades || []).forEach((t) => {
            if (t.signal_id) map[t.signal_id] = t;
          });
          setTradesBySig(map);
        })
        .catch(() => undefined);
    };
    load();
    const t = window.setInterval(load, 5000);
    return () => {
      active = false;
      window.clearInterval(t);
    };
  }, [cycles.XAUUSD?.cycle_id, cycles.BTCUSD?.cycle_id, positions.length]);

  const tone: Record<string, string> = {
    taken: "border-profit/50 text-emerald-300",
    vetoed: "border-loss/50 text-rose-300",
    skipped: "border-warn/50 text-amber-200",
    error: "border-loss/50 text-rose-300",
  };

  return (
    <Glass className="flex h-full min-h-[300px] flex-col p-3 sm:p-4" title="Signals & Trade P&L History">
      <div className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {!decisions.length && <p className="py-6 text-center text-xs text-slate-500">No signals recorded yet.</p>}
        {decisions.map((r) => {
          const openMatch = r.signal_id ? positions.find((p) => p.signal_id === r.signal_id) : undefined;
          const closedMatch = r.signal_id ? tradesBySig[r.signal_id] : undefined;
          const pnl = openMatch ? (openMatch.unrealized_pnl ?? 0) + (openMatch.realized_pnl ?? 0) : closedMatch?.pnl;
          return (
            <div key={r.id} className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 text-[12px]">
              <div className="flex min-w-0 items-start gap-2">
                <span className={`chip flex-none ${tone[r.outcome] ?? "border-white/10 text-slate-300"}`}>{r.outcome}</span>
                <div className="min-w-0">
                  <div className="text-slate-200">
                    <b>{r.instrument === "BTCUSD" ? "BTCUSDT" : "PAXGUSDT"}</b> · <span className="num text-slate-500">{dateTime(r.ts)}</span>
                  </div>
                  <div className="truncate text-[11px] text-slate-400">{r.summary}</div>
                </div>
              </div>
              {pnl != null && (
                <div className="flex-none text-right">
                  <div className={`num text-xs font-bold ${pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                    {pnl >= 0 ? "+" : ""}{usd(pnl)}
                  </div>
                  <div className="text-[9.5px] text-slate-500">{openMatch ? "LIVE" : closedMatch?.reason ?? "CLOSED"}</div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Glass>
  );
}

export function SignalsView() {
  return (
    <div className="grid h-full grid-cols-1 gap-3 overflow-y-auto pb-2 xl:grid-cols-2">
      <div className="flex min-h-0 flex-col gap-3">
        <LivePositions />
      </div>
      <div className="min-h-0">
        <SignalFeed />
      </div>
    </div>
  );
}
