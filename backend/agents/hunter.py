"""Hunter: rule-based sweep + displacement detection with exact trade numbers."""
from __future__ import annotations

from ..core.models import AgentResult, AgentStatus
from ..core.quant_strategies import detect_quant_strategies
from ..core.regime_engine import detect_regime
from ..core.strategy import detect_latest, map_liquidity
from .base import Agent, CycleContext


class HunterAgent(Agent):
    name = "Hunter"
    role = "Regime & Strategy Selector"

    def _run(self, ctx: CycleContext) -> AgentResult:
        reg = detect_regime(ctx.frames.get("4H"))
        regime_name = reg["regime"]
        enabled = getattr(ctx.services, "enabled_strategies", None)
        setups = detect_quant_strategies(ctx.frames, ctx.instrument, enabled=enabled, regime=regime_name)
        if not setups:
            # Lazy Cartographer fallback: only compute liquidity pools when Quant strategies yield no setup
            if not ctx.levels:
                df5 = ctx.frames["5M"]
                hist = df5.iloc[-864:-(ctx.services.params.confirm_candles + 1)]
                ctx.levels = map_liquidity(hist, ctx.instrument, ctx.services.params)
            setups = detect_latest(ctx.frames["5M"], ctx.instrument, ctx.levels, ctx.services.params)
        ctx.setups = setups
        if not setups:
            ctx.halted = True
            return AgentResult(
                agent=self.name, status=AgentStatus.SKIP,
                summary=f"Regime [{regime_name} · ADX {reg['adx']}]: no {regime_name} setup on last close.",
                data={"regime": reg},
            )
        best = max(setups, key=lambda s: (s.level.strength, s.displacement_ratio))
        ctx.setup = best
        unit = "pips" if best.extension_unit == "pips" else "%"
        return AgentResult(
            agent=self.name, status=AgentStatus.OK, confidence=min(1.0, best.displacement_ratio / 3),
            summary=(f"{best.direction} candidate: {best.level.name} {best.level.price:.2f} swept by "
                     f"{best.extension_depth:g}{unit}, displacement {best.displacement_ratio:.2f}x avg body."),
            data={"setup": best.model_dump(), "candidates": len(setups)},
        )
