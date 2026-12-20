"""Scout: market data (5M/15M/4H/Daily), spread and account snapshot from MT5 or Demo."""
from __future__ import annotations

from ..core.indicators import resample, to_frame
from ..core.models import AgentResult, AgentStatus
from .base import Agent, CycleContext


class ScoutAgent(Agent):
    name = "Scout"
    role = "Data"

    def _run(self, ctx: CycleContext) -> AgentResult:
        svc = ctx.services
        source = svc.state.data_source
        if source == "binance":
            candles = svc.binance.klines(ctx.instrument, "5m", 500)
            df4 = svc.binance.klines_df(ctx.instrument, "4h", 250)
            df1d = svc.binance.klines_df(ctx.instrument, "1d", 250)
            ctx.spread_points = 10.0 if ctx.instrument == "BTCUSD" else 25.0
        elif source == "mt5" and svc.mt5.connected:
            candles = svc.mt5.rates(ctx.instrument, "M5", 2000)
            snap = svc.mt5.symbol_snapshot(ctx.instrument) or {}
            ctx.spread_points = float(snap.get("spread_points", 0.0))
            ctx.tick_value, ctx.tick_size = snap.get("tick_value"), snap.get("tick_size")
            df4 = df1d = None
        else:
            source = "demo"
            candles = svc.feed.candles(ctx.instrument, 2500)
            ctx.spread_points = svc.feed.spread_points(ctx.instrument)
            df4 = df1d = None
        if len(candles) < 100:
            ctx.halted = True
            return AgentResult(agent=self.name, status=AgentStatus.ERROR, summary=f"Not enough {ctx.instrument} data ({len(candles)} candles).")
        ctx.candles = candles
        df5 = to_frame(candles)
        ctx.frames = {
            "5M": df5,
            "15M": resample(df5, "15min"),
            "4H": df4 if (df4 is not None and not df4.empty) else resample(df5, "4h"),
            "D": df1d if (df1d is not None and not df1d.empty) else resample(df5, "1D"),
        }
        ctx.equity = svc.equity()
        last = candles[-1]
        return AgentResult(
            agent=self.name, status=AgentStatus.OK, confidence=1.0,
            summary=f"{ctx.instrument} {last['close']:.2f} · spread {ctx.spread_points:.0f} pts · {len(candles)} bars ({source})",
            data={"source": source, "last": last, "spread_points": ctx.spread_points, "equity": ctx.equity,
                  "bars": {k: len(v) for k, v in ctx.frames.items()}},
        )
