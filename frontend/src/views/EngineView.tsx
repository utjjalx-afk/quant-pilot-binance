import { Glass } from "../components/Glass";
import { AGENTS } from "../lib/types";
import { useStore } from "../store/useStore";

const STATUS_STYLE: Record<string, string> = {
  ok: "border-emerald-400/40 bg-emerald-500/15 text-emerald-300",
  skip: "border-slate-500/40 bg-slate-500/15 text-slate-300",
  veto: "border-amber-400/40 bg-amber-500/15 text-amber-300",
  error: "border-rose-400/40 bg-rose-500/15 text-rose-300",
  idle: "border-white/10 bg-white/5 text-slate-400",
};

const CORE_MODULES = [
  {
    id: "regime_engine",
    file: "backend/core/regime_engine.py",
    title: "Regime Engine ('Mausam')",
    parent: "Inside Hunter",
    color: "#38bdf8",
    desc: "Classifies closed 4H candles into UPTREND, DOWNTREND, or SIDEWAYS using EMA(50), EMA(200), and ADX(14) >= 20.",
  },
  {
    id: "quant_strategies",
    file: "backend/core/quant_strategies.py",
    title: "Quant Strategies Engine",
    parent: "Inside Hunter",
    color: "#a78bfa",
    desc: "Runs QuantDesk-verified Binance setups (MACD_RELOADED_4H, RBD_SND_4H, TRIPLE_CCI_MFI_4H, BB_ENHANCED_4H, ZENDOG_V3_1D) + lazy Cartographer fallback.",
  },
  {
    id: "aegis_risk",
    file: "backend/core/risk.py · expectancy_governor.py",
    title: "AEGIS Risk + 20-Trade Expectancy Governor",
    parent: "Inside Guardian",
    color: "#10b981",
    desc: "Enforces spread, drawdown, RR, cooldown, kill-switch & lot sizing — plus NEXUS 20-trade rolling Expectancy Governor (auto-blocks losing sides).",
  },
  {
    id: "paper_mt5_journal",
    file: "backend/core/paper_engine.py · db.py",
    title: "Order Router & SQLite Journal",
    parent: "Inside Executioner",
    color: "#f59e0b",
    desc: "Routes approved trades to Paper Engine or MT5 Bridge and logs every decision, trace, and closed P&L directly to SQLite.",
  },
];

export function EngineView() {
  const agents = useStore((s) => s.agents);
  const instrument = useStore((s) => s.instrument);
  const dataSource = useStore((s) => s.dataSource);
  const execution = useStore((s) => s.execution);
  const analystMode = useStore((s) => s.analystMode);
  const rules = useStore((s) => s.rules);
  const lastCycle = useStore((s) => s.lastCycle[s.instrument]);

  const hunterState = agents["Hunter"]?.last;
  const regimeInfo = (hunterState?.data?.regime as { regime?: string; adx?: number; trend_pct?: number } | undefined) ?? null;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pr-0.5">
      {/* Header */}
      <Glass className="p-3 sm:p-4" glow="none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-white sm:text-lg">
              4-Engine Trading Pipeline
            </h2>
            <p className="text-xs text-slate-400">
              Scout → Hunter → Guardian → Executioner (Lean architecture · {instrument === "BTCUSD" ? "BTCUSDT" : "PAXGUSDT"})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1 text-cyan-200">
              DATA: {dataSource.toUpperCase()}
            </span>
            <span className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-200">
              EXEC: {execution.toUpperCase()}
            </span>
            <span className="rounded-lg border border-violet-400/30 bg-violet-500/10 px-2.5 py-1 text-violet-200">
              ANALYST: {analystMode.toUpperCase()}
            </span>
            {regimeInfo?.regime && (
              <span className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1 text-amber-200">
                MAUSAM: {regimeInfo.regime} {regimeInfo.adx != null ? `(ADX ${regimeInfo.adx})` : ""}
              </span>
            )}
          </div>
        </div>
      </Glass>

      {/* Live 4-Engine Pipeline Cards */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {AGENTS.map((ag, idx) => {
          const live = agents[ag.name]?.last;
          const status = live?.status ?? "idle";
          return (
            <Glass key={ag.name} className="flex flex-col justify-between p-3 sm:p-4" glow="none">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-lg font-mono text-xs font-bold text-slate-950"
                      style={{ backgroundColor: ag.color }}
                    >
                      {idx + 1}
                    </span>
                    <div>
                      <div className="font-display text-sm font-semibold text-white">{ag.name}</div>
                      <div className="text-[11px] text-slate-400">{ag.role}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                    {live?.latency_ms != null && (
                      <span className="text-slate-400">{live.latency_ms.toFixed(1)}ms</span>
                    )}
                    <span className={`rounded border px-2 py-0.5 uppercase ${STATUS_STYLE[status] ?? STATUS_STYLE.idle}`}>
                      {status}
                    </span>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-slate-300">{ag.blurb}</p>
              </div>

              <div className="mt-3 rounded-lg border border-white/[0.06] bg-black/30 px-2.5 py-2 text-[11px]">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Latest Output</div>
                <div className="mt-0.5 text-slate-200">
                  {live?.summary ?? "Waiting for next market cycle..."}
                </div>
              </div>
            </Glass>
          );
        })}
      </div>

      {/* Core Sub-Engines */}
      <Glass className="p-3 sm:p-4" glow="none">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-white">Core Sub-Engines & Modules</h3>
            <p className="text-[11px] text-slate-400">
              Internal quantitative & risk engines powering the 4-stage pipeline
              {lastCycle?.outcome ? ` · Last cycle outcome: ${lastCycle.outcome.toUpperCase()}` : ""}
            </p>
          </div>
          {rules && (
            <div className="font-mono text-[11px] text-slate-400">
              Risk {rules.risk_per_trade_pct}% · Max Open {rules.max_open_trades} · Min Conf {rules.min_confidence}/10
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {CORE_MODULES.map((m) => (
            <div key={m.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-xs font-semibold text-white" style={{ color: m.color }}>
                  {m.title}
                </span>
                <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  {m.parent}
                </span>
              </div>
              <div className="mt-1 font-mono text-[10.5px] text-slate-500">{m.file}</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{m.desc}</p>
            </div>
          ))}
        </div>
      </Glass>
    </div>
  );
}
