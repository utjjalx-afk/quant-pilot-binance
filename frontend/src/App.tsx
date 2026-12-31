import { lazy, Suspense, useEffect } from "react";
import { useStore } from "./store/useStore";
import { connectLive, loadCandles } from "./lib/live";
import { TopBar } from "./components/TopBar";
import { Dock } from "./components/Dock";
import { Footer } from "./components/Footer";
import { Toasts } from "./components/Toasts";
import { CommandPalette } from "./components/CommandPalette";
import { AccountPanel } from "./components/AccountPanel";
import { WhyThisTrade } from "./components/WhyThisTrade";
import { StrategiesView } from "./views/StrategiesView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import type { ViewId } from "./lib/types";

const EngineView = lazy(() => import("./views/EngineView").then((m) => ({ default: m.EngineView })));
const OptionsView = lazy(() => import("./views/OptionsView").then((m) => ({ default: m.OptionsView })));
const ChartView = lazy(() => import("./views/ChartView").then((m) => ({ default: m.ChartView })));
const SignalsView = lazy(() => import("./views/SignalsView").then((m) => ({ default: m.SignalsView })));
const BacktestView = lazy(() => import("./views/BacktestView").then((m) => ({ default: m.BacktestView })));
const JournalView = lazy(() => import("./views/JournalView").then((m) => ({ default: m.JournalView })));
const HistoryView = lazy(() => import("./views/HistoryView").then((m) => ({ default: m.HistoryView })));
const SettingsView = lazy(() => import("./views/SettingsView").then((m) => ({ default: m.SettingsView })));

function Banner() {
  const banner = useStore((s) => s.banner);
  const wsConnected = useStore((s) => s.wsConnected);
  const text = !wsConnected ? "Connecting to the QUANT PILOT backend…" : banner;
  if (!text) return null;
  return (
    <div className="flex h-6 items-center justify-center gap-2 border-b border-cyan-400/15 bg-cyan-500/[0.05] text-[11px] text-cyan-100/85">
      <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? "bg-emerald-400" : "bg-amber-400 animate-pulse"}`} />
      {text}
    </div>
  );
}

function View({ id }: { id: ViewId }) {
  switch (id) {
    case "strategies": return <StrategiesView />;
    case "engine": return <EngineView />;
    case "options": return <OptionsView />;
    case "chart": return <ChartView />;
    case "signals": return <SignalsView />;
    case "backtest": return <BacktestView />;
    case "journal": return <JournalView />;
    case "history": return <HistoryView />;
    case "settings": return <SettingsView />;
  }
}

export default function App() {
  const view = useStore((s) => s.view);
  const instrument = useStore((s) => s.instrument);

  useEffect(() => connectLive(), []);
  useEffect(() => {
    loadCandles(instrument).catch(() => undefined);
  }, [instrument]);

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      <TopBar />
      <Banner />
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-2 pb-24 sm:p-3 sm:pb-24 lg:pb-10 xl:grid-cols-[minmax(0,1fr)_380px] xl:overflow-hidden">
        <section className="relative min-h-[340px] sm:min-h-[460px] xl:min-h-0">
          <ErrorBoundary label={`the ${view} view`}>
            <Suspense fallback={<div className="skeleton h-full rounded-2xl" />}>
              <View id={view} />
            </Suspense>
          </ErrorBoundary>
        </section>
        <aside className="min-h-0 overflow-y-auto pr-0.5">
          <div className="flex flex-col gap-3 pb-2">
            <ErrorBoundary label="the account panel"><AccountPanel /></ErrorBoundary>
            <ErrorBoundary label="the trade explainer"><WhyThisTrade compact={false} /></ErrorBoundary>
          </div>
        </aside>
      </main>
      {/* Mobile-only bottom dock; desktop uses integrated TopBar tabs */}
      <div className="lg:hidden"><Dock /></div>
      <Footer />
      <Toasts />
      <CommandPalette />
    </div>
  );
}
