import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
import { Glass } from "../components/Glass";
import { Mt5ExecutionLog, Mt5StatusCard } from "../components/Mt5Panels";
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

function PaperPositionsCard() {
  const positions = useStore((s) => s.positions).filter(isPaper);
  const candles = useStore((s) => s.candles);
  const totalRunningPnl = positions.reduce((sum, p) => sum + (p.unrealized_pnl ?? 0) + (p.realized_pnl ?? 0), 0);

  const close = async (id: string) => {
    await post(`/api/paper/close/${id}`);
  };

  return (
    <Glass
      className="p-3 sm:p-4"
      title="Paper Running Positions (Real-Time P&L)"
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
        <p className="py-5 text-center text-xs text-slate-500">No open paper positions right now. Approved signals appear here live.</p>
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

function PaperSignalFeed() {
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
    <Glass className="flex h-full min-h-[300px] flex-col p-3 sm:p-4" title="Paper Signals & Trade P&L History">
      <div className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {!decisions.length && <p className="py-6 text-center text-xs text-slate-500">No paper signals recorded yet.</p>}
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

function Mt5PositionsPanel() {
  const pos = useStore((s) => s.mt5Positions);
  const deals = useStore((s) => s.mt5Deals);
  const connected = useStore((s) => s.mt5?.connected);
  const totalMt5Pnl = pos.reduce((s, p) => s + (p.profit ?? 0), 0);

  const closeMt5 = async (ticket: number) => {
    await post(`/api/mt5/close/${ticket}`);
  };

  return (
    <div className="flex flex-col gap-3">
      <Mt5StatusCard />
      <Glass
        className="p-3 sm:p-4"
        title="MT5 Open Positions"
        right={
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">{pos.length} open</span>
            {pos.length > 0 && (
              <span className={`num rounded px-2 py-0.5 font-semibold ${totalMt5Pnl >= 0 ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>
                {totalMt5Pnl >= 0 ? "+" : ""}{usd(totalMt5Pnl)}
              </span>
            )}
          </div>
        }
      >
        {!connected ? (
          <p className="py-4 text-center text-xs text-slate-500">MT5 terminal not connected. Open MetaTrader 5 to view live MT5 positions &amp; deals.</p>
        ) : !pos.length ? (
          <p className="py-4 text-center text-xs text-slate-500">No open MT5 positions.</p>
        ) : (
          <div className="mt-2 space-y-2">
            {pos.map((p) => (
              <div key={p.ticket} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/30 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`chip ${p.type === "BUY" ? "border-profit/50 text-emerald-300" : "border-loss/50 text-rose-300"}`}>
                      {p.type}
                    </span>
                    <span className="font-display text-sm font-semibold text-white">{p.symbol}</span>
                    <span className="num text-xs text-slate-400">{p.volume} lots · #{p.ticket}</span>
                  </div>
                  <div className="num mt-1 text-[11px] text-slate-400">
                    Open {px(p.price_open)} · Now {px(p.price_current)} · SL {px(p.sl)} · TP {px(p.tp)}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`num text-sm font-bold ${p.profit >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                    {p.profit >= 0 ? "+" : ""}{usd(p.profit)}
                  </span>
                  <button onClick={() => void closeMt5(p.ticket)} className="btn-danger px-2.5 py-1.5 text-xs">Close</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Glass>

      <Glass className="p-3 sm:p-4" title="MT5 Recent Deals" glow="none">
        {!deals.length ? (
          <p className="py-4 text-center text-xs text-slate-500">No recent MT5 deals.</p>
        ) : (
          <div className="mt-2 max-h-48 space-y-1 overflow-y-auto pr-1">
            {deals.slice(0, 20).map((d) => (
              <div key={d.ticket} className="num flex items-center justify-between border-b border-white/[0.05] py-1.5 text-[11px] text-slate-300">
                <span>#{d.ticket} {d.symbol} {d.type} {d.entry}</span>
                <span>{d.volume} @ {px(d.price)}</span>
                <span className={`font-semibold ${d.profit >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                  {d.profit >= 0 ? "+" : ""}{usd(d.profit)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Glass>
    </div>
  );
}

function OptionSignalPanel() {
  const qty = useStore((s) => s.optionsLot);
  const [states, setStates] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState<string>("");

  const loadAll = async () => {
    try {
      const [s4, s1d] = await Promise.all([
        api<any>("/api/options/state?bot_id=bot_4h"),
        api<any>("/api/options/state?bot_id=bot_1d"),
      ]);
      setStates({ bot_4h: s4, bot_1d: s1d });
    } catch {
      // handled by api()
    }
  };

  useEffect(() => {
    loadAll();
    const t = window.setInterval(loadAll, 2500);
    return () => window.clearInterval(t);
  }, []);

  const execOpt = async (botId: string) => {
    setBusy(botId);
    try {
      await post("/api/options/execute", { qty, bot_id: botId });
      await loadAll();
    } finally {
      setBusy("");
    }
  };

  const closeOpt = async (botId: string) => {
    setBusy(botId);
    try {
      await post("/api/options/close", { bot_id: botId });
      await loadAll();
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-2">
      {(["bot_4h", "bot_1d"] as const).map((bid) => {
        const st = states[bid];
        const m = st?.market;
        const play = m?.play;
        const open = st?.open_pos;
        const title = bid === "bot_4h" ? "Bot 1: 4H_Base (Plan B v2 + Session)" : "Bot 2: 1D_Pure (00:00 UTC Close-Only)";
        return (
          <Glass key={bid} className="flex flex-col gap-3 p-3 sm:p-4" title={title} right={
            <span className="font-mono text-[11px] text-violet-200">
              {m?.spot ? `$${m.spot.toLocaleString()} · IV ${(m.iv * 100).toFixed(1)}%` : "Loading…"}
            </span>
          }>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>Mausam ({m?.tf?.toUpperCase() ?? "—"}): <b className="text-white">{m?.regime?.regime ?? "—"}</b> (ADX {m?.regime?.adx ?? "—"})</span>
              <span className="num">
                Eq: <b className="text-white">{st?.account ? usd(st.account.equity) : "—"}</b> · Lot: <b className="text-cyan-200">{qty} BTC</b>
              </span>
            </div>

            {open ? (
              <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-cyan-200">OPEN · {open.label} ({open.qty} BTC)</div>
                    <div className="num mt-0.5 font-mono text-[11px] text-slate-200">{open.action} · DTE {open.dte_left}d</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className={`num font-mono text-sm font-bold ${open.unrealized_pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                      {open.unrealized_pnl >= 0 ? "+" : ""}{usd(open.unrealized_pnl)}
                    </div>
                    <button onClick={() => void closeOpt(bid)} disabled={busy === bid} className="btn-danger px-2.5 py-1 text-xs">
                      Close
                    </button>
                  </div>
                </div>
              </div>
            ) : play ? (
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/[0.06] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-emerald-200">{play.label}</div>
                    <div className="num mt-0.5 font-mono text-white">{play.action}</div>
                  </div>
                  <button
                    onClick={() => void execOpt(bid)}
                    disabled={busy === bid}
                    className="rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 font-semibold text-emerald-100 hover:bg-emerald-500/30"
                  >
                    {busy === bid ? "Executing..." : `Execute (${qty} BTC)`}
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-3 font-mono text-[11px] text-slate-300">
                  <span>Credit: <b className="text-emerald-300">${(play.credit_per_btc * qty).toFixed(2)}</b></span>
                  <span>Max Risk: <b className="text-rose-300">${(play.max_loss_per_btc * qty).toFixed(2)}</b></span>
                  <span>TP {play.tp_rule} · SL {play.sl_rule}</span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-white/[0.08] bg-black/30 p-3 text-xs text-slate-400">
                Status: <b className="text-amber-300">WAIT</b> — No active Options signal on {m?.tf?.toUpperCase() ?? "—"} right now.
              </div>
            )}
          </Glass>
        );
      })}
    </div>
  );
}

export function SignalsView() {
  const [tab, setTab] = useState<"paper" | "mt5" | "option">("paper");
  const paperCount = useStore((s) => s.positions).filter(isPaper).length;
  const mt5Count = useStore((s) => s.mt5Positions).length;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pb-2">
      {/* 3-Version Switcher: Paper vs MT5 vs Option */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-slate-900/80 p-2">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setTab("paper")}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${tab === "paper" ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-200" : "text-slate-400 hover:text-white"
              }`}
          >
            Paper (Binance) {paperCount > 0 ? `(${paperCount})` : ""}
          </button>
          <button
            onClick={() => setTab("mt5")}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${tab === "mt5" ? "border border-cyan-400/50 bg-cyan-500/20 text-cyan-200" : "text-slate-400 hover:text-white"
              }`}
          >
            MT5 {mt5Count > 0 ? `(${mt5Count})` : ""}
          </button>
          <button
            onClick={() => setTab("option")}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${tab === "option" ? "border border-violet-400/50 bg-violet-500/20 text-violet-200" : "text-slate-400 hover:text-white"
              }`}
          >
            Option (BTC)
          </button>
        </div>
        <span className="hidden text-[11px] text-slate-400 sm:inline">
          {tab === "paper"
            ? "Live Binance Paper Trading & P&L"
            : tab === "mt5"
              ? "MetaTrader 5 Positions, Deals & Execution Log"
              : "Live BTC Options Signals (4H_Base & 1D_Pure · Delta IV)"}
        </span>
      </div>

      {tab === "paper" ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-2">
          <div className="flex min-h-0 flex-col gap-3">
            <PaperPositionsCard />
          </div>
          <div className="min-h-0">
            <PaperSignalFeed />
          </div>
        </div>
      ) : tab === "mt5" ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-2">
          <Mt5PositionsPanel />
          <div className="min-h-0">
            <Mt5ExecutionLog />
          </div>
        </div>
      ) : (
        <OptionSignalPanel />
      )}
    </div>
  );
}
