import { useEffect, useState } from "react";
import { api, post } from "../lib/api";
import { useStore } from "../store/useStore";
import type { AgentName } from "../lib/types";

interface StrategyItem {
  id: string;
  name: string;
  regimes?: string[];
  instruments: string[];
  binance_symbols: string[];
  timeframe: string;
  verdict: string;
  net_pct: string;
  dsr_pct: string;
  sharpe: string;
  max_dd_pct: string;
  pf: string;
  oos_2026_pct: string;
  rules: string;
  enabled: boolean;
  in_regime?: boolean;
}

interface RegimeInfo {
  regime: "UPTREND" | "DOWNTREND" | "SIDEWAYS";
  adx: number;
  ema50: number;
  ema200: number;
  trend_pct: number;
}

const REGIME_BADGE: Record<string, string> = {
  UPTREND: "border-emerald-400/40 bg-emerald-500/15 text-emerald-300",
  DOWNTREND: "border-rose-400/40 bg-rose-500/15 text-rose-300",
  SIDEWAYS: "border-amber-400/40 bg-amber-500/15 text-amber-300",
};

const AGENT_ORDER: AgentName[] = ["Scout", "Cartographer", "Hunter", "Analyst", "Guardian", "Executioner", "Chronicler"];

export function StrategiesView() {
  const [items, setItems] = useState<StrategyItem[]>([]);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [regimes, setRegimes] = useState<Record<string, RegimeInfo>>({});
  const [loading, setLoading] = useState(true);
  const agents = useStore((s) => s.agents);
  const lastCycle = useStore((s) => s.lastCycle);
  const instrument = useStore((s) => s.instrument);
  const mode = useStore((s) => s.mode);
  const pushToast = useStore((s) => s.pushToast);

  const load = async () => {
    try {
      const res = await api<{ ok: boolean; prices: Record<string, number>; regimes?: Record<string, RegimeInfo>; strategies: StrategyItem[] }>("/api/strategies");
      if (res.ok) {
        setItems(res.strategies);
        setPrices(res.prices || {});
        setRegimes(res.regimes || {});
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, []);

  const toggle = async (id: string, enabled: boolean) => {
    setItems((prev) => prev.map((s) => (s.id === id ? { ...s, enabled } : s)));
    const res = await post<{ ok: boolean; message?: string }>("/api/strategies/toggle", { id, enabled });
    if (!res.ok) {
      pushToast({ level: "error", title: "Strategy Toggle", message: res.message ?? "Failed" });
      load();
    } else {
      pushToast({ level: "info", title: id, message: enabled ? "Strategy enabled for live Binance scan" : "Strategy paused" });
    }
  };

  const activeCount = items.filter((s) => s.enabled).length;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pr-1">
      {/* Header Strip */}
      <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 p-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold text-white">QuantDesk Strategy Desk</h1>
            <span className="rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
              {mode || "BINANCE PAPER"} · {activeCount}/{items.length} Active
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Live Binance Spot feed (BTCUSDT &amp; PAXGUSDT Gold) · Paper trading execution only
          </p>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-3">
          {([
            { key: "BTCUSD", label: "BTCUSDT (4H)", color: "text-cyan-300" },
            { key: "XAUUSD", label: "PAXGUSDT Gold (4H)", color: "text-amber-300" },
          ] as const).map((m) => {
            const reg = regimes[m.key];
            const px = prices[m.key];
            return (
              <div key={m.key} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-right">
                <div className="flex items-center justify-end gap-2">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">{m.label}</span>
                  {reg && (
                    <span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${REGIME_BADGE[reg.regime] ?? REGIME_BADGE.SIDEWAYS}`}>
                      {reg.regime} · ADX {reg.adx}
                    </span>
                  )}
                </div>
                <div className={`num text-sm font-semibold ${m.color}`}>
                  {px ? `$${px.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Strategy Cards Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-48 rounded-2xl" />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {items.map((st) => (
            <div
              key={st.id}
              className={`flex flex-col justify-between rounded-2xl border p-4 transition-colors ${
                st.enabled ? "border-cyan-400/25 bg-slate-900/75" : "border-white/10 bg-slate-900/40 opacity-75"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{st.name}</span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">{st.timeframe}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          st.verdict === "PASS_ELITE"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-cyan-500/20 text-cyan-300"
                        }`}
                      >
                        {st.verdict}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                      {st.binance_symbols.map((sym) => (
                        <span key={sym} className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-slate-200">
                          {sym}
                        </span>
                      ))}
                      {(st.regimes ?? []).map((r) => (
                        <span key={r} className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${REGIME_BADGE[r] ?? "border-white/10 text-slate-300"}`}>
                          {r}
                        </span>
                      ))}
                      {st.enabled && st.in_regime && (
                        <span className="rounded border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          IN REGIME
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => toggle(st.id, !st.enabled)}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                      st.enabled
                        ? "border border-emerald-400/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                        : "border border-white/15 bg-white/5 text-slate-400 hover:bg-white/10"
                    }`}
                  >
                    {st.enabled ? "ACTIVE" : "PAUSED"}
                  </button>
                </div>

                {/* QuantDesk Metrics Grid */}
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-white/5 bg-black/25 p-2.5 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-400">4Y Net%</div>
                    <div className="num font-semibold text-emerald-300">{st.net_pct}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">DSR%</div>
                    <div className="num font-semibold text-cyan-300">{st.dsr_pct}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Sharpe</div>
                    <div className="num font-semibold text-white">{st.sharpe}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">MaxDD%</div>
                    <div className="num font-semibold text-amber-300">{st.max_dd_pct}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Profit Factor</div>
                    <div className="num font-semibold text-white">{st.pf}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">OOS 2026%</div>
                    <div className="num font-semibold text-emerald-300">{st.oos_2026_pct}</div>
                  </div>
                </div>
              </div>

              <div className="mt-3 border-t border-white/5 pt-2 text-[11px] text-slate-300">
                <span className="font-medium text-slate-400">Rules: </span>
                {st.rules}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Agent & Core Engines Pipeline Status */}
      <div className="glass rounded-2xl border border-white/10 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-300">Agent &amp; Core Engine Pipeline Status</span>
          <span className="text-[10px] text-slate-500">regime_engine.py · quant_strategies.py · 7 Agents</span>
        </div>

        {/* 2 Core Engines: regime_engine.py & quant_strategies.py */}
        <div className="mb-2.5 grid grid-cols-1 gap-2 md:grid-cols-2">
          <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-200">
              <span>Regime Engine (regime_engine.py)</span>
              <span className="uppercase text-[9px]">LIVE</span>
            </div>
            <div className="mt-1 text-[10.5px] text-slate-200">
              BTC: <b>{regimes.BTCUSD?.regime ?? "—"}</b> (ADX {regimes.BTCUSD?.adx ?? "—"}) · PAXG: <b>{regimes.XAUUSD?.regime ?? "—"}</b> (ADX {regimes.XAUUSD?.adx ?? "—"})
            </div>
          </div>

          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-200">
              <span>Quant Strategies (quant_strategies.py)</span>
              <span className="uppercase text-[9px]">{activeCount}/{items.length} ON</span>
            </div>
            <div className="mt-1 truncate text-[10.5px] text-slate-200">
              In Regime: {items.filter((s) => s.enabled && s.in_regime).map((s) => s.id).join(", ") || "None"}
            </div>
          </div>
        </div>

        {/* 7 Pipeline Agents (hydrated from WS or lastCycle) */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {AGENT_ORDER.map((name) => {
            const traceMatch = lastCycle[instrument]?.trace?.find((t) => t.agent === name);
            const st = agents[name]?.last?.status ?? traceMatch?.status ?? "idle";
            const summary = agents[name]?.last?.summary ?? traceMatch?.summary ?? "Waiting for next bar";
            const badge =
              st === "ok"
                ? "text-emerald-300 border-emerald-500/30 bg-emerald-500/10"
                : st === "veto" || st === "error"
                ? "text-rose-300 border-rose-500/30 bg-rose-500/10"
                : "text-slate-300 border-white/10 bg-white/[0.03]";
            return (
              <div key={name} title={summary} className={`rounded-xl border px-2.5 py-2 ${badge}`}>
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>{name}</span>
                  <span className="uppercase text-[9px] opacity-80">{st}</span>
                </div>
                <div className="mt-1 truncate text-[10px] opacity-75">{summary}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
