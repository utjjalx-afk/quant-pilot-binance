import { useEffect, useState } from "react";
import { Glass } from "../components/Glass";
import { OptionPayoffChart } from "../components/OptionPayoffChart";
import { api } from "../lib/api";
import { usd } from "../lib/format";

interface OptionPlay {
  strat: string;
  label: string;
  direction: string;
  action: string;
  legs: { side: string; type: string; strike: number }[];
  credit_per_btc: number;
  max_loss_per_btc: number;
  tp_rule: string;
  sl_rule: string;
  hold_days: number;
}

interface BotInfo {
  id: string;
  name: string;
  short: string;
  tf: string;
  use_session: boolean;
  badge: string;
  equity: number;
  realized_pnl: number;
  unrealized_pnl?: number;
  has_open: boolean;
  closed_count: number;
}

interface OptionsState {
  ok: boolean;
  bot_id: string;
  bots: BotInfo[];
  market: {
    ok: boolean;
    tf?: string;
    message?: string;
    spot?: number;
    iv?: number;
    rv30?: number;
    vrp?: number;
    er21?: number;
    session_ok?: boolean;
    iv_info?: { source: string; expiry: string; dte: number; contracts_scanned: number };
    regime?: { regime: string; adx: number; ema50: number; ema200: number };
    play?: OptionPlay | null;
  };
  account: {
    capital: number;
    realized_pnl: number;
    unrealized_pnl: number;
    equity: number;
    closed_count: number;
  };
  open_pos: {
    id: string;
    strat?: string;
    label: string;
    direction: string;
    action: string;
    legs?: { side: string; type: string; strike: number }[];
    qty: number;
    entry_spot: number;
    entry_iv: number;
    credit_usd: number;
    max_loss_usd: number;
    unrealized_pnl: number;
    dte_left: number;
    tp_rule: string;
    sl_rule: string;
  } | null;
  closed: {
    id: string;
    label: string;
    action: string;
    qty: number;
    credit_usd: number;
    pnl: number;
    reason: string;
  }[];
}

export function OptionsView() {
  const [botId, setBotId] = useState<string>("bot_4h");
  const [data, setData] = useState<OptionsState | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async (targetBot = botId) => {
    try {
      const res = await api<OptionsState>(`/api/options/state?bot_id=${targetBot}`);
      if (res.ok) setData(res);
    } catch {
      // handled by api()
    }
  };

  useEffect(() => {
    load(botId);
    const t = window.setInterval(() => load(botId), 2500);
    return () => window.clearInterval(t);
  }, [botId]);

  const closePos = async () => {
    setBusy(true);
    try {
      await api("/api/options/close", { method: "POST", body: JSON.stringify({ bot_id: botId }) });
      await load(botId);
    } finally {
      setBusy(false);
    }
  };

  const resetPaper = async () => {
    setBusy(true);
    try {
      await api("/api/options/reset", {
        method: "POST",
        body: JSON.stringify({ starting_balance: 10000, bot_id: botId }),
      });
      await load(botId);
    } finally {
      setBusy(false);
    }
  };

  const m = data?.market;
  const acc = data?.account;
  const open = data?.open_pos;
  const bots = data?.bots ?? [];
  const activeBot = bots.find((b) => b.id === botId);

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto pr-0.5">
      {/* Header + Data Source Pills */}
      <Glass className="p-3 sm:p-4" glow="none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-white sm:text-lg">
              BTC Options Desk (APEX DELTA · 2 Bots)
            </h2>
            <p className="text-xs text-slate-400">
              {activeBot ? activeBot.badge : "4H_Base & 1D_Pure · Regime Engine"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
            <span className="rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2 py-1 text-cyan-200">
              BINANCE FUTURES (BTCUSDT)
            </span>
            <span className="rounded-lg border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-violet-200">
              {m?.iv_info?.source === "delta_exchange_india"
                ? `DELTA EXCHANGE IV (${m.iv_info.contracts_scanned} contracts)`
                : "RV30 FALLBACK IV"}
            </span>
          </div>
        </div>

        {/* 2-Bot Strategy Selector */}
        {bots.length > 0 && (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {bots.map((b) => {
              const selected = b.id === botId;
              return (
                <button
                  key={b.id}
                  onClick={() => setBotId(b.id)}
                  className={`rounded-xl border p-2.5 text-left transition-colors ${
                    selected
                      ? "border-cyan-400/50 bg-cyan-500/15"
                      : "border-white/[0.08] bg-white/[0.02] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-xs font-semibold text-white">{b.name}</span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200">
                      {b.tf.toUpperCase()}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>Eq: <b className="num text-white">{usd(b.equity)}</b></span>
                    <span>
                      P&amp;L:{" "}
                      <b className={`num ${(b.realized_pnl + (b.unrealized_pnl ?? 0)) >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                        {(b.realized_pnl + (b.unrealized_pnl ?? 0)) >= 0 ? "+" : ""}
                        {usd(b.realized_pnl + (b.unrealized_pnl ?? 0))}
                      </b>
                    </span>
                    <span>{b.has_open ? "1 OPEN" : `${b.closed_count} closed`}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Glass>

      {/* Account & Live Volatility KPIs */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Glass className="p-3" glow="none">
          <div className="text-[10.5px] text-slate-400">Options Equity ({activeBot?.short ?? "4H"})</div>
          <div className="num mt-0.5 font-display text-base font-semibold text-white">
            {acc ? usd(acc.equity) : "…"}
          </div>
          <div className="num text-[11px] text-slate-400">
            Real: <span className={(acc?.realized_pnl ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"}>{acc ? usd(acc.realized_pnl) : "—"}</span>
            {" · "}
            Unrl: <span className={(acc?.unrealized_pnl ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"}>{acc ? `${acc.unrealized_pnl >= 0 ? "+" : ""}${usd(acc.unrealized_pnl)}` : "—"}</span>
          </div>
        </Glass>
        <Glass className="p-3" glow="none">
          <div className="text-[10.5px] text-slate-400">BTC Spot / Futures</div>
          <div className="num mt-0.5 font-display text-base font-semibold text-cyan-200">
            {m?.spot ? `$${m.spot.toLocaleString()}` : "…"}
          </div>
          <div className="num text-[11px] text-slate-400">
            {m?.tf?.toUpperCase() ?? "4H"} Mausam: <b className="text-white">{m?.regime?.regime ?? "—"}</b> (ADX {m?.regime?.adx ?? "—"})
          </div>
        </Glass>
        <Glass className="p-3" glow="none">
          <div className="text-[10.5px] text-slate-400">Live ATM IV (Delta)</div>
          <div className="num mt-0.5 font-display text-base font-semibold text-violet-200">
            {m?.iv != null ? `${(m.iv * 100).toFixed(1)}%` : "…"}
          </div>
          <div className="num text-[11px] text-slate-400">
            Exp: {m?.iv_info?.expiry ?? "—"} ({m?.iv_info?.dte ?? "—"}d)
          </div>
        </Glass>
        <Glass className="p-3" glow="none">
          <div className="text-[10.5px] text-slate-400">RV30 &amp; VRP Spread</div>
          <div className="num mt-0.5 font-display text-base font-semibold text-emerald-200">
            {m?.rv30 != null ? `${(m.rv30 * 100).toFixed(1)}%` : "…"}
          </div>
          <div className="num text-[11px] text-slate-400">
            VRP: {m?.vrp != null ? `${m.vrp >= 0 ? "+" : ""}${(m.vrp * 100).toFixed(1)}%` : "—"} · ER {m?.er21 ?? "—"}
          </div>
        </Glass>
      </div>

      {/* Interactive Strategy PayOff Chart (Delta-style Expiry vs Target Date) */}
      {(() => {
        const legs = open?.legs ?? m?.play?.legs ?? [];
        if (!m?.spot || !m?.iv || !legs.length) return null;
        const qtyUsed = open ? open.qty : 0.1;
        const creditUsd = open ? open.credit_usd : (m.play ? m.play.credit_per_btc * qtyUsed : 0);
        const maxLossUsd = open ? open.max_loss_usd : (m.play ? m.play.max_loss_per_btc * qtyUsed : 0);
        const dte = open ? open.dte_left : (m.play?.hold_days ?? 7);
        return (
          <OptionPayoffChart
            title={open ? `${open.label} (OPEN)` : (m.play?.label ?? "Active Setup")}
            spot={m.spot}
            iv={m.iv}
            qty={qtyUsed}
            creditUsd={creditUsd}
            maxLossUsd={maxLossUsd}
            dteLeft={dte}
            legs={legs}
          />
        );
      })()}

      {/* Profit & Payoff Projection */}
      {(() => {
        const baseEq = acc?.equity ?? 5000;
        // Grounded 5Y backtested monthly rates: 4H_Base+Regime (+267% 5Y => ~2.2%/mo), 1D_Pure (+90.1% 5Y => ~1.15%/mo)
        const baseMo = botId === "bot_1d" ? 0.0115 : 0.022;
        const scenarios = [
          { label: "Conservative (0.5x)", r: baseMo * 0.5, cls: "text-slate-300" },
          { label: "Base Case (5Y Backtest)", r: baseMo, cls: "text-emerald-300" },
          { label: "Optimistic (Strong Trend)", r: baseMo * 1.4, cls: "text-cyan-300" },
        ];
        const horizons = [
          { label: "1 Month", m: 1 },
          { label: "3 Months", m: 3 },
          { label: "6 Months", m: 6 },
          { label: "1 Year", m: 12 },
        ];

        const activePlay = open ?? m?.play;
        const qtyUsed = open ? open.qty : 0.1;
        const creditUsd = open ? open.credit_usd : (m?.play ? m.play.credit_per_btc * qtyUsed : 0);
        const maxLossUsd = open ? open.max_loss_usd : (m?.play ? m.play.max_loss_per_btc * qtyUsed : 0);
        const stratKey = open?.strat ?? m?.play?.strat ?? "";
        const tpFrac = stratKey.startsWith("3_") ? 0.70 : stratKey.startsWith("8_") ? 0.55 : 0.65;
        const tpUsd = creditUsd * tpFrac;
        const crPerBtc = qtyUsed > 0 ? creditUsd / qtyUsed : 0;
        const legs = open?.legs ?? m?.play?.legs ?? [];
        const shortCall = legs.find((l) => l.side === "SELL" && l.type === "C")?.strike;
        const shortPut = legs.find((l) => l.side === "SELL" && l.type === "P")?.strike;
        const beText = [
          shortCall ? `≤ $${Math.round(shortCall + crPerBtc).toLocaleString()}` : null,
          shortPut ? `≥ $${Math.round(shortPut - crPerBtc).toLocaleString()}` : null,
        ].filter(Boolean).join(" & ");

        return (
          <Glass className="p-3 sm:p-4" glow="none">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-white">
                  Option Profit &amp; Payoff Projection ({activeBot?.short ?? "4H_Base"})
                </h3>
                <p className="text-[11px] text-slate-400">
                  Live trade payoff + compounded projection on current {usd(baseEq)} equity
                </p>
              </div>
              <span className="rounded border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-200">
                {botId === "bot_1d" ? "5Y PF 1.70 · +90.1%" : "5Y PF 2.03 · +267.0%"}
              </span>
            </div>

            {activePlay && (
              <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl border border-white/[0.07] bg-black/25 p-2.5 text-xs sm:grid-cols-4">
                <div>
                  <div className="text-[10px] text-slate-400">Max Profit (OTM)</div>
                  <div className="num font-mono font-semibold text-emerald-300">+${creditUsd.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Auto-TP ({Math.round(tpFrac * 100)}%)</div>
                  <div className="num font-mono font-semibold text-cyan-300">+${tpUsd.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Max Risk (Wing)</div>
                  <div className="num font-mono font-semibold text-rose-300">-${maxLossUsd.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Breakeven BTC</div>
                  <div className="num font-mono font-semibold text-white">{beText || "—"}</div>
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-slate-400">
                    <th className="py-1.5 pr-2">Scenario</th>
                    {horizons.map((h) => (
                      <th key={h.label} className="px-2 py-1.5 text-right">{h.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {scenarios.map((sc) => (
                    <tr key={sc.label} className="border-b border-white/[0.04]">
                      <td className={`py-1.5 pr-2 font-sans font-medium ${sc.cls}`}>{sc.label}</td>
                      {horizons.map((h) => {
                        const proj = baseEq * Math.pow(1 + sc.r, h.m);
                        const gain = proj - baseEq;
                        return (
                          <td key={h.label} className="num px-2 py-1.5 text-right">
                            <div className="text-white">{usd(proj, 0)}</div>
                            <div className="text-[10px] text-emerald-300/90">+${gain.toFixed(0)}</div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 text-[10px] text-slate-500">
              *Projection uses 5-year backtested monthly return rates; actual results vary with IV, regime shifts &amp; lot sizing.
            </div>
          </Glass>
        );
      })()}

      {/* Open Position + Closed Trades */}
      <Glass className="p-3 sm:p-4" glow="none">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-display text-sm font-semibold text-white">
            Paper Options Journal ({activeBot?.short ?? "4H_Base"})
          </span>
          <button onClick={resetPaper} disabled={busy} className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-slate-400 hover:text-white">
            Reset $10k
          </button>
        </div>

        {open && (
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/35 bg-cyan-500/10 p-3 text-xs">
            <div>
              <div className="font-semibold text-cyan-200">OPEN · {open.label} ({open.qty} BTC)</div>
              <div className="num mt-0.5 font-mono text-[11px] text-slate-200">{open.action} · DTE left: {open.dte_left}d</div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className={`num font-mono text-sm font-bold ${open.unrealized_pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                  {open.unrealized_pnl >= 0 ? "+" : ""}{usd(open.unrealized_pnl)}
                </div>
                <div className="text-[10px] text-slate-400">Credit ${open.credit_usd}</div>
              </div>
              <button
                onClick={closePos}
                disabled={busy}
                className="rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/30"
              >
                Close Now
              </button>
            </div>
          </div>
        )}

        {!data?.closed?.length ? (
          <div className="text-xs text-slate-500">No closed option trades yet for {activeBot?.short ?? "this bot"}.</div>
        ) : (
          <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto pr-1 text-xs">
            {data.closed.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-1.5">
                <span className="font-semibold text-slate-200">{t.label} ({t.qty} BTC)</span>
                <span className="num font-mono text-[11px] text-slate-400">{t.action}</span>
                <span className={`num font-mono font-semibold ${t.pnl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                  {t.pnl >= 0 ? "+" : ""}{usd(t.pnl)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Glass>
    </div>
  );
}
