import { useStore } from "../store/useStore";
import { Glass } from "./Glass";
import { DrawdownGauge, EquityCurve } from "./Metrics";
import { KillSwitch } from "./KillSwitch";
import { usd } from "../lib/format";

export function AccountPanel() {
  const { kpis, equity, execution, mt5 } = useStore();

  if (!kpis) {
    return (
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-28 rounded-2xl" />)}
      </div>
    );
  }
  const breach = kpis.drawdown_pct >= kpis.dd_limit_pct;
  const shieldState = kpis.kill_switch ? "killed" : breach ? "breach" : "ok";
  const realized = kpis.realized_pnl ?? 0;
  const unrealized = kpis.unrealized_pnl ?? 0;
  const acct = execution === "mt5" ? mt5?.account : undefined;

  return (
    <div className="flex flex-col gap-3">
      <Glass glow={shieldState === "ok" ? "profit" : "loss"} className="p-4" tour="kpis">
        <div className="flex items-center justify-between">
          <div className="label">{acct ? `MT5 · ${acct.login}` : "Binance Paper Account"} · AEGIS {shieldState === "ok" ? "ARMED" : shieldState.toUpperCase()}</div>
          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
            shieldState === "ok" ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300" : "border-rose-400/40 bg-rose-500/15 text-rose-300"
          }`}>
            {shieldState === "ok" ? "RISK OK" : shieldState.toUpperCase()}
          </span>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <div className="font-display text-[26px] font-bold leading-none text-white">
            {usd(kpis.equity)}
          </div>
          <div className={`num text-xs font-semibold ${kpis.today_pnl >= 0 ? "text-profit" : "text-loss"}`}>
            {kpis.today_pnl >= 0 ? "+" : ""}{usd(kpis.today_pnl)} today ({kpis.today_pnl_pct >= 0 ? "+" : ""}{kpis.today_pnl_pct.toFixed(2)}%)
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-white/[0.06] bg-black/25 px-2.5 py-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Realized P&amp;L</div>
            <div className={`num text-sm font-semibold ${realized >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
              {realized >= 0 ? "+" : ""}{usd(realized)}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-black/25 px-2.5 py-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Unrealized P&amp;L</div>
            <div className={`num text-sm font-semibold ${unrealized >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
              {unrealized >= 0 ? "+" : ""}{usd(unrealized)}
            </div>
          </div>
        </div>

        <div className="mt-2 grid grid-cols-3 gap-2">
          {[
            { k: "Balance", v: usd(kpis.balance, 2), sub: "settled" },
            { k: "Win rate", v: `${kpis.win_rate.toFixed(1)}%`, sub: `${kpis.trades} trades` },
            { k: "Open risk", v: usd(kpis.open_risk, 0), sub: `${kpis.open_risk_pct.toFixed(2)}%` },
          ].map((x) => (
            <div key={x.k} className="rounded-xl border border-white/[0.06] bg-black/20 px-2.5 py-2">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">{x.k}</div>
              <div className="num text-xs font-semibold text-slate-100">{x.v}</div>
              <div className="text-[10px] text-slate-500">{x.sub}</div>
            </div>
          ))}
        </div>
      </Glass>

      <Glass className="px-4 pb-3 pt-3" title="Paper Equity Curve">
        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
          <span>Eq: <strong className="num text-white">{usd(kpis.equity)}</strong></span>
          <span>Realized: <strong className={`num ${realized >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{realized >= 0 ? "+" : ""}{usd(realized)}</strong></span>
          <span>Unrealized: <strong className={`num ${unrealized >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{unrealized >= 0 ? "+" : ""}{usd(unrealized)}</strong></span>
        </div>
        <div className="mt-2"><EquityCurve points={equity.slice(-400)} color="auto" height={78} /></div>
      </Glass>

      <div className="grid grid-cols-[128px_1fr] gap-3">
        <Glass className="p-3" title="Daily drawdown">
          <div className="mt-2"><DrawdownGauge value={kpis.drawdown_pct} limit={kpis.dd_limit_pct} /></div>
        </Glass>
        <Glass glow="loss" className="p-3"><KillSwitch /></Glass>
      </div>
    </div>
  );
}
