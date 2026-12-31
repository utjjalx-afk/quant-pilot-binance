import { useEffect, useMemo, useState } from "react";
import { Glass } from "../components/Glass";
import { api } from "../lib/api";
import { dateTime, px, usd } from "../lib/format";

interface UnifiedTrade {
  id: string;
  category: "FUTURES" | "OPTION";
  symbolOrBot: string;
  strategy: string;
  direction: string;
  size: number;
  entryPx: number | null;
  exitPx: number | null;
  openedAt: number;
  closedAt: number;
  reason: string;
  pnl: number;
}

function fmtDuration(start: number, end: number): string {
  const sec = Math.max(0, Math.round(end - start));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

export function HistoryView() {
  const [trades, setTrades] = useState<UnifiedTrade[]>([]);
  const [loading, setLoading] = useState(true);
  const [catFilter, setCatFilter] = useState<"ALL" | "FUTURES" | "OPTION">("ALL");

  const loadHistory = async () => {
    try {
      const [jRes, opt4h, opt1d] = await Promise.all([
        api<{ trades?: any[] }>("/api/journal?limit=250"),
        api<{ closed?: any[] }>("/api/options/state?bot_id=bot_4h"),
        api<{ closed?: any[] }>("/api/options/state?bot_id=bot_1d"),
      ]);

      const futRows: UnifiedTrade[] = (jRes?.trades || []).map((t) => {
        const sigParts = String(t.signal_id || "").split("-");
        const stratName = sigParts.length >= 2 ? sigParts[1] : String(t.instrument || "FUTURES");
        return {
          id: String(t.id || `${t.signal_id}-${t.closed_at}`),
          category: "FUTURES",
          symbolOrBot: String(t.instrument || "—"),
          strategy: stratName,
          direction: String(t.direction || "—"),
          size: Number(t.volume || 0),
          entryPx: t.entry != null ? Number(t.entry) : null,
          exitPx: t.exit != null ? Number(t.exit) : null,
          openedAt: Number(t.opened_at || 0),
          closedAt: Number(t.closed_at || 0),
          reason: String(t.reason || "Closed"),
          pnl: Number(t.pnl || 0),
        };
      });

      const mapOpt = (rows: any[], botLabel: string): UnifiedTrade[] =>
        (rows || []).map((o) => ({
          id: String(o.id || `${botLabel}-${o.closed_at}`),
          category: "OPTION",
          symbolOrBot: `BTC · ${botLabel}`,
          strategy: String(o.action || o.label || o.strat || "OPTION"),
          direction: String(o.direction || "NEUTRAL"),
          size: Number(o.qty || 0),
          entryPx: o.entry_spot != null ? Number(o.entry_spot) : null,
          exitPx: o.exit_spot != null ? Number(o.exit_spot) : null,
          openedAt: Number(o.opened_at || 0),
          closedAt: Number(o.closed_at || 0),
          reason: String(o.reason || "Closed"),
          pnl: Number(o.pnl || 0),
        }));

      const all = [
        ...futRows,
        ...mapOpt(opt4h?.closed || [], "4H_Base"),
        ...mapOpt(opt1d?.closed || [], "1D_Pure"),
      ].sort((a, b) => b.closedAt - a.closedAt);

      setTrades(all);
    } catch {
      // handled by api()
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
    const id = window.setInterval(loadHistory, 5000);
    return () => window.clearInterval(id);
  }, []);

  const filtered = useMemo(
    () => (catFilter === "ALL" ? trades : trades.filter((t) => t.category === catFilter)),
    [trades, catFilter]
  );

  const stats = useMemo(() => {
    const n = filtered.length;
    const wins = filtered.filter((t) => t.pnl > 0).length;
    const losses = filtered.filter((t) => t.pnl < 0).length;
    const net = filtered.reduce((acc, t) => acc + t.pnl, 0);
    const wr = n > 0 ? (wins / n) * 100 : 0;
    return { n, wins, losses, net, wr };
  }, [filtered]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">Trade History (IST)</h2>
          <p className="text-xs text-slate-400">Complete Futures &amp; Options closed trade log with Entry &amp; Exit Date/Time in IST.</p>
        </div>
        <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-900/70 p-1">
          {(["ALL", "FUTURES", "OPTION"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setCatFilter(tab)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                catFilter === tab ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40" : "text-slate-400 hover:text-white"
              }`}
            >
              {tab === "ALL" ? "All Trades" : tab === "FUTURES" ? "Futures" : "Options"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Glass className="p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Total Trades</div>
          <div className="num mt-1 text-xl font-semibold text-white">{stats.n}</div>
        </Glass>
        <Glass className="p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Win / Loss</div>
          <div className="num mt-1 text-xl font-semibold text-white">
            <span className="text-profit">{stats.wins}W</span> / <span className="text-loss">{stats.losses}L</span>
          </div>
        </Glass>
        <Glass className="p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Win Rate</div>
          <div className="num mt-1 text-xl font-semibold text-cyan-200">{stats.wr.toFixed(1)}%</div>
        </Glass>
        <Glass className="p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Net Realized P&amp;L</div>
          <div className={`num mt-1 text-xl font-semibold ${stats.net >= 0 ? "text-profit" : "text-loss"}`}>
            {stats.net >= 0 ? "+" : ""}{usd(stats.net)}
          </div>
        </Glass>
      </div>

      <Glass className="overflow-hidden p-0">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-400">Loading trade history…</div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">No closed trades recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-white/[0.03] text-[10.5px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Instrument / Bot</th>
                  <th className="px-3 py-2.5">Strategy / Action</th>
                  <th className="px-3 py-2.5">Side</th>
                  <th className="px-3 py-2.5 text-right">Size</th>
                  <th className="px-3 py-2.5 text-right">Entry Px</th>
                  <th className="px-3 py-2.5 text-right">Exit Px</th>
                  <th className="px-3 py-2.5">Entry Time (IST)</th>
                  <th className="px-3 py-2.5">Exit Time (IST)</th>
                  <th className="px-3 py-2.5">Duration</th>
                  <th className="px-3 py-2.5">Exit Reason</th>
                  <th className="px-3 py-2.5 text-right">P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((t) => {
                  const pos = t.pnl > 0;
                  const neg = t.pnl < 0;
                  return (
                    <tr key={t.id} className="hover:bg-white/[0.02]">
                      <td className="px-3 py-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            t.category === "OPTION"
                              ? "bg-violet-500/20 text-violet-200 border border-violet-400/30"
                              : "bg-cyan-500/20 text-cyan-200 border border-cyan-400/30"
                          }`}
                        >
                          {t.category}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-medium text-white whitespace-nowrap">{t.symbolOrBot}</td>
                      <td className="px-3 py-2 text-slate-300 max-w-[240px] truncate" title={t.strategy}>{t.strategy}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`font-semibold ${
                            t.direction === "LONG" || t.direction === "BULLISH"
                              ? "text-profit"
                              : t.direction === "SHORT" || t.direction === "BEARISH"
                              ? "text-loss"
                              : "text-amber-300"
                          }`}
                        >
                          {t.direction}
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right text-slate-300">{t.size.toFixed(2)}</td>
                      <td className="num px-3 py-2 text-right text-slate-200">{px(t.entryPx, t.symbolOrBot)}</td>
                      <td className="num px-3 py-2 text-right text-slate-200">{px(t.exitPx, t.symbolOrBot)}</td>
                      <td className="num px-3 py-2 text-slate-300 whitespace-nowrap">{t.openedAt ? dateTime(t.openedAt) : "—"}</td>
                      <td className="num px-3 py-2 text-slate-300 whitespace-nowrap">{t.closedAt ? dateTime(t.closedAt) : "—"}</td>
                      <td className="num px-3 py-2 text-slate-400 whitespace-nowrap">
                        {t.openedAt && t.closedAt ? fmtDuration(t.openedAt, t.closedAt) : "—"}
                      </td>
                      <td className="px-3 py-2 text-slate-300 whitespace-nowrap">{t.reason}</td>
                      <td className={`num px-3 py-2 text-right font-semibold whitespace-nowrap ${pos ? "text-profit" : neg ? "text-loss" : "text-slate-300"}`}>
                        {pos ? "+" : ""}{usd(t.pnl)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Glass>
    </div>
  );
}
