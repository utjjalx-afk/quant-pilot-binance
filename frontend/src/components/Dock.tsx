import { useStore } from "../store/useStore";
import type { ViewId } from "../lib/types";

export const DOCK_ITEMS: { id: ViewId; label: string; icon: string }[] = [
  { id: "strategies", label: "Strategies", icon: "🎯" },
  { id: "engine", label: "Engine", icon: "🧠" },
  { id: "options", label: "Option", icon: "💎" },
  { id: "chart", label: "Chart", icon: "📈" },
  { id: "signals", label: "Signals", icon: "⚡" },
  { id: "backtest", label: "Backtest", icon: "🧪" },
  { id: "journal", label: "Journal", icon: "📓" },
  { id: "history", label: "History", icon: "📜" },
  { id: "settings", label: "Settings", icon: "⚙" },
];

/** Mobile-first bottom navigation bar (fits 320px+ screens with 48px touch targets). */
export function Dock() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  return (
    <div className="pointer-events-none fixed inset-x-2 bottom-8 z-50 flex justify-center" data-tour="dock">
      <nav className="pointer-events-auto grid w-full max-w-md grid-cols-9 gap-1 rounded-2xl border border-white/10 bg-slate-900/95 p-1.5 shadow-xl backdrop-blur-md">
        {DOCK_ITEMS.map((it) => {
          const active = view === it.id;
          return (
            <button
              key={it.id}
              onClick={() => setView(it.id)}
              aria-label={it.label}
              className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-medium transition-colors ${
                active
                  ? "border border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                  : "border border-transparent text-slate-400 active:bg-white/10 hover:text-white"
              }`}
            >
              <span className="text-sm leading-none">{it.icon}</span>
              <span className="w-full truncate text-center leading-tight">{it.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
