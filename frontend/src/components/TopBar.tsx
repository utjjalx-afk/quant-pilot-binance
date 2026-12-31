import { Wordmark } from "./Logo";
import { useStore } from "../store/useStore";
import { post } from "../lib/api";
import type { ViewId } from "../lib/types";

const NAV_TABS: { id: ViewId; label: string }[] = [
  { id: "strategies", label: "Strategies" },
  { id: "engine", label: "Engine" },
  { id: "options", label: "Option" },
  { id: "chart", label: "Live Chart" },
  { id: "signals", label: "Signals" },
  { id: "backtest", label: "Backtest" },
  { id: "journal", label: "Journal" },
  { id: "history", label: "History" },
  { id: "settings", label: "Settings" },
];

const MODE_STYLE: Record<string, string> = {
  "BINANCE PAPER": "border-emerald-400/50 text-emerald-200 bg-emerald-500/10",
  DEMO: "border-cyan-neon/50 text-cyan-200 bg-cyan-500/10",
  PAPER: "border-violet-neon/50 text-violet-200 bg-violet-500/10",
};

export function ModePill() {
  const mode = useStore((s) => s.mode);
  return (
    <span className={`chip font-mono text-[10px] tracking-widest ${MODE_STYLE[mode] ?? MODE_STYLE["BINANCE PAPER"]}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
      {mode}
    </span>
  );
}

export function TopBar() {
  const { view, setView, beginner, toggle, set, wsConnected, autoFutures, autoOptions } = useStore();

  const toggleAuto = async (target: "futures" | "options") => {
    const next = target === "futures" ? !autoFutures : !autoOptions;
    try {
      const res = await post<{ ok: boolean; futures: boolean; options: boolean }>("/api/auto-trading", {
        [target]: next,
      });
      if (res.ok) {
        set({ autoFutures: res.futures, autoOptions: res.options });
        useStore.getState().pushToast({
          level: next ? "success" : "warning",
          title: `${target === "futures" ? "Futures" : "Options"} Auto-Trading ${next ? "ENABLED" : "PAUSED"}`,
          message: next ? "Auto execution is active." : "Auto execution paused (signals still live).",
        });
      }
    } catch {
      // toast shown by api
    }
  };

  return (
    <header className="relative z-40 flex h-12 items-center gap-2 border-b border-white/[0.08] bg-slate-950/95 px-2.5 backdrop-blur-xl sm:h-14 sm:gap-4 sm:px-4">
      <Wordmark compact />

      {/* Integrated Pro Terminal Navigation */}
      <nav className="hidden items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1 lg:flex">
        {NAV_TABS.map((t) => {
          const active = view === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setView(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                active ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40" : "text-slate-400 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
        <button
          onClick={() => void toggleAuto("futures")}
          title="Click to toggle Futures Auto-Trading"
          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
            autoFutures
              ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
              : "border-amber-400/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${autoFutures ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
          FUT AUTO: {autoFutures ? "ON" : "OFF"}
        </button>
        <button
          onClick={() => void toggleAuto("options")}
          title="Click to toggle BTC Options Auto-Trading"
          className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
            autoOptions
              ? "border-violet-400/45 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25"
              : "border-amber-400/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${autoOptions ? "bg-violet-400 animate-pulse" : "bg-amber-400"}`} />
          OPT AUTO: {autoOptions ? "ON" : "OFF"}
        </button>
        <span title={wsConnected ? "Live stream connected" : "Reconnecting"} className={`h-2 w-2 rounded-full sm:hidden ${wsConnected ? "bg-profit shadow-profit" : "bg-warn animate-pulse"}`} />
        <div className="hidden items-center gap-2 sm:flex">
          <ModePill />
          <span title={wsConnected ? "Live stream connected" : "Reconnecting"} className={`h-2 w-2 rounded-full ${wsConnected ? "bg-profit shadow-profit" : "bg-warn animate-pulse"}`} />
        </div>
        <button
          onClick={() => toggle("beginner")}
          title="Beginner hides technical details; Pro shows full metrics"
          className="btn-ghost px-2.5 py-1.5 text-xs"
        >
          <span className={beginner ? "text-cyan-200" : "text-slate-500"}>Beginner</span>
          <span className="text-slate-600">/</span>
          <span className={!beginner ? "text-violet-200" : "text-slate-500"}>Pro</span>
        </button>
        <button onClick={() => set({ paletteOpen: true })} className="btn-ghost hidden px-2.5 py-1.5 font-mono text-[11px] md:inline-flex">
          Ctrl K
        </button>
      </div>
    </header>
  );
}
