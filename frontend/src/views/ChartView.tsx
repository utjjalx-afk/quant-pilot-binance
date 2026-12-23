import { useEffect, useRef, useState } from "react";
import { createChart, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp, type SeriesMarker, type Time } from "lightweight-charts";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { Glass } from "../components/Glass";
import type { Candle, Instrument, PaperPosition } from "../lib/types";
import { px } from "../lib/format";

const TIMEFRAMES = ["5m", "15m", "1h", "4h", "1d"] as const;
type TF = (typeof TIMEFRAMES)[number];

interface ClosedTradeRow {
  id: number;
  instrument: string;
  direction: "LONG" | "SHORT";
  entry_price: number;
  exit_price: number | null;
  pnl: number | null;
  opened_at: number | null;
  closed_at: number | null;
  close_reason: string | null;
}

function snapToCandleTime(ts: number, candles: Candle[]): UTCTimestamp | null {
  if (!candles.length || !ts) return null;
  let best = candles[0].time;
  let bestDiff = Math.abs(candles[0].time - ts);
  for (let i = 1; i < candles.length; i++) {
    const diff = Math.abs(candles[i].time - ts);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candles[i].time;
    }
  }
  return best as UTCTimestamp;
}

export function InstrumentTabs() {
  const instrument = useStore((s) => s.instrument);
  const set = useStore((s) => s.set);
  const last = useStore((s) => s.candles);
  return (
    <div className="flex gap-1.5 rounded-xl border border-white/[0.08] bg-black/30 p-1">
      {(["BTCUSD", "XAUUSD"] as Instrument[]).map((i) => {
        const c = last[i]?.[last[i]!.length - 1];
        const label = i === "BTCUSD" ? "BTCUSDT" : "PAXGUSDT (Gold)";
        return (
          <button
            key={i}
            onClick={() => set({ instrument: i })}
            className={`rounded-lg px-3 py-1 text-left text-xs transition-colors ${
              instrument === i ? "bg-cyan-500/20 text-white border border-cyan-400/40" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <div className="font-display font-semibold">{label}</div>
            <div className="num text-[10.5px] opacity-80">{c ? px(c.close, i) : "…"}</div>
          </button>
        );
      })}
    </div>
  );
}

export function ChartView() {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<IPriceLine[]>([]);
  const fittedKey = useRef<string>("");

  const instrument = useStore((s) => s.instrument);
  const positions = useStore((s) => s.positions);
  const cycle = useStore((s) => s.lastCycle[s.instrument]);

  const [tf, setTf] = useState<TF>("15m");
  const [tfCandles, setTfCandles] = useState<Candle[]>([]);
  const [closedTrades, setClosedTrades] = useState<ClosedTradeRow[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string>("");

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: "#94a3b8", fontFamily: "JetBrains Mono", fontSize: 11 },
      grid: { vertLines: { color: "rgba(255,255,255,.04)" }, horzLines: { color: "rgba(255,255,255,.04)" } },
      rightPriceScale: { borderColor: "rgba(255,255,255,.1)" },
      timeScale: { borderColor: "rgba(255,255,255,.1)", timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: "rgba(34,211,238,.45)" }, horzLine: { color: "rgba(34,211,238,.45)" } },
    });
    series.current = c.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#f43f5e",
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
      borderVisible: false,
    });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      lines.current = [];
    };
  }, []);

  // Poll live Binance candles every 5s + closed paper trades from journal
  useEffect(() => {
    let active = true;
    const fetchAll = async () => {
      try {
        const [cRes, jRes] = await Promise.all([
          api<{ ok: boolean; candles: Candle[] }>(`/api/candles?instrument=${instrument}&interval=${tf}&n=300`),
          api<{ trades: ClosedTradeRow[] }>("/api/journal?limit=100"),
        ]);
        if (!active) return;
        if (cRes.ok && Array.isArray(cRes.candles)) {
          setTfCandles(cRes.candles);
          setLastUpdated(new Date().toLocaleTimeString());
        }
        if (Array.isArray(jRes.trades)) {
          setClosedTrades(jRes.trades.filter((t) => t.instrument === instrument));
        }
      } catch {
        // handled by api() toast
      }
    };
    fetchAll();
    const timer = window.setInterval(fetchAll, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [instrument, tf]);

  // Render candles
  useEffect(() => {
    if (!series.current || !tfCandles.length) return;
    series.current.setData(
      tfCandles.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })),
    );
    const key = `${instrument}:${tf}`;
    if (fittedKey.current !== key) {
      chart.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, tfCandles.length - 120), to: tfCandles.length + 6 });
      fittedKey.current = key;
    }
  }, [tfCandles, instrument, tf]);

  // Render Open Positions (Entry/SL/TP1/TP2 lines) + Historical Entry/Exit Markers
  useEffect(() => {
    const s = series.current;
    if (!s || !tfCandles.length) return;

    lines.current.forEach((l) => s.removePriceLine(l));
    lines.current = [];

    const markers: SeriesMarker<Time>[] = [];
    const openForInst = positions.filter((p): p is PaperPosition => "instrument" in p && p.instrument === instrument);

    // 1. Open Paper Positions -> Price Lines + Entry Markers
    openForInst.forEach((p) => {
      lines.current.push(s.createPriceLine({ price: p.entry_price, color: "#22d3ee", lineWidth: 2, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: `ENTRY ${p.direction}` }));
      lines.current.push(s.createPriceLine({ price: p.stop_loss, color: "#f43f5e", lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "SL" }));
      lines.current.push(s.createPriceLine({ price: p.take_profit_1, color: "#10b981", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "TP1" }));
      lines.current.push(s.createPriceLine({ price: p.take_profit_2, color: "#34d399", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: "TP2" }));
      const mTime = snapToCandleTime(p.opened_at, tfCandles);
      if (mTime) {
        markers.push({
          time: mTime,
          position: p.direction === "LONG" ? "belowBar" : "aboveBar",
          color: "#22d3ee",
          shape: p.direction === "LONG" ? "arrowUp" : "arrowDown",
          text: `${p.direction} @ ${p.entry_price}`,
        });
      }
    });

    // 2. Closed Paper Trades -> Entry & Exit Markers
    closedTrades.forEach((t) => {
      if (t.opened_at) {
        const et = snapToCandleTime(t.opened_at, tfCandles);
        if (et) {
          markers.push({
            time: et,
            position: t.direction === "LONG" ? "belowBar" : "aboveBar",
            color: "#38bdf8",
            shape: t.direction === "LONG" ? "arrowUp" : "arrowDown",
            text: `IN ${t.direction}`,
          });
        }
      }
      if (t.closed_at) {
        const xt = snapToCandleTime(t.closed_at, tfCandles);
        const pnl = t.pnl ?? 0;
        if (xt) {
          markers.push({
            time: xt,
            position: t.direction === "LONG" ? "aboveBar" : "belowBar",
            color: pnl >= 0 ? "#10b981" : "#f43f5e",
            shape: "circle",
            text: `EXIT ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(0)}`,
          });
        }
      }
    });

    // 3. Latest signal candidate if no open position yet
    if (openForInst.length === 0 && cycle?.setup) {
      const st = cycle.setup;
      lines.current.push(s.createPriceLine({ price: st.entry_price, color: "rgba(34,211,238,.6)", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: `${st.level.name} ENTRY` }));
      lines.current.push(s.createPriceLine({ price: st.stop_loss, color: "rgba(244,63,94,.6)", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: "SL" }));
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    s.setMarkers(markers);
  }, [tfCandles, positions, closedTrades, cycle, instrument]);

  const lastBar = tfCandles[tfCandles.length - 1];

  return (
    <div className="flex h-full flex-col gap-3">
      <Glass className="flex min-h-[360px] flex-1 flex-col p-2.5 sm:min-h-[460px] sm:p-3 xl:min-h-[540px]" glow="none">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
          <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-start sm:gap-3">
            <InstrumentTabs />
            <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-white/[0.08] bg-black/30 p-1">
              {TIMEFRAMES.map((item) => (
                <button
                  key={item}
                  onClick={() => setTf(item)}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition-colors sm:px-2.5 sm:text-xs ${
                    tf === item ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40" : "text-slate-400 hover:text-white"
                  }`}
                >
                  {item.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 sm:gap-3 sm:text-xs">
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              LIVE BINANCE ({tf.toUpperCase()})
            </span>
            {lastBar && (
              <span className="num text-slate-200">
                O {lastBar.open.toFixed(2)} · H {lastBar.high.toFixed(2)} · L {lastBar.low.toFixed(2)} · C {lastBar.close.toFixed(2)}
              </span>
            )}
            {lastUpdated && <span className="hidden text-[11px] text-slate-500 md:inline">upd {lastUpdated}</span>}
          </div>
        </div>

        <div className="min-h-0 flex-1" data-testid="live-chart">
          <div ref={el} className="h-full w-full" />
        </div>
      </Glass>
    </div>
  );
}
