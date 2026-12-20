import { useStore } from "../store/useStore";
import type { ViewId } from "../lib/types";

export const DOCK_ITEMS: { id: ViewId; label: string; icon: string }[] = [
  { id: "strategies", label: "Strategies", icon: "🎯" },
  { id: "chart", label: "Chart", icon: "📈" },
  { id: "signals", label: "Signals", icon: "⚡" },
  { id: "backtest", label: "Backtest", icon: "🧪" },
  { id: "journal", label: "Journal", icon: "📓" },
  { id: "settings", label: "Settings", icon: "⚙" },
];

/** Clean flat navigation bar (no 3D/spring magnification). */
export function Dock() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center" data-tour="dock">
      <nav className="pointer-events-auto flex items-center gap-1.5 rounded-2xl border border-white/10 bg-slate-900/95 px-2.5 py-2 shadow-xl backdrop-blur-md">
        {DOCK_ITEMS.map((it) => {
          const active = view === it.id;
          return (
            <button
              key={it.id}
              onClick={() => setView(it.id)}
              aria-label={it.label}
              className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                active
                  ? "border border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                  : "border border-transparent text-slate-300 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              <span>{it.icon}</span>
              <span>{it.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
