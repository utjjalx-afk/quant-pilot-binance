"""Orchestrator: owns all services and runs the 7-agent pipeline every 5M candle close."""
from __future__ import annotations

import asyncio
import logging
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional

from ..agents import (AnalystAgent, CartographerAgent, ChroniclerAgent, ExecutionerAgent, GuardianAgent, HunterAgent,
                      PIPELINE_ORDER, ScoutAgent)
from ..agents.base import CycleContext
from ..agents.chronicler import build_daily_review
from ..config import INSTRUMENTS, Settings
from .binance_feed import BinanceFeed
from .db import Database
from .demo_data import DemoFeed
from .events import EventHub
from .indicators import session_for, session_info
from .models import AgentStatus
from .mt5_client import MT5Bridge
from .paper_engine import PaperEngine
from .risk import GuardianState, RiskRules
from .strategy import StrategyParams, map_liquidity

log = logging.getLogger("quantpilot.orchestrator")


@dataclass
class RuntimeState:
    data_source: str = "binance"  # binance | demo | mt5
    execution: str = "paper"  # paper only for Binance mode
    paused: bool = False
    scenario_until: float = 0.0
    banner: Optional[str] = None
    cycles: int = 0
    last_cycle: dict[str, dict] = field(default_factory=dict)
    mt5_sync: dict = field(default_factory=lambda: {"positions": [], "deals": []})
    last_seen_bar: dict[str, int] = field(default_factory=dict)


class Services:
    """Dependency container passed to agents through the cycle context."""

    def __init__(self, settings: Settings, hub: EventHub, mt5_module: Any = None) -> None:
        self.settings = settings
        self.hub = hub
        self.db = Database(settings.db_path)
        self.rules = RiskRules(**(self.db.kv_get("rules", {}) or {}))
        if not self.db.kv_get("rules"):
            self.rules.session_filter = False  # 24/7 Binance BTCUSDT & PAXGUSDT
        self.params = StrategyParams(**(self.db.kv_get("params", {}) or {}))
        self.guardian_state = GuardianState()
        self.state = RuntimeState()
        self.feed = DemoFeed(INSTRUMENTS)
        self.binance = BinanceFeed()
        self.paper = PaperEngine(settings.starting_balance)
        self._restore_paper_state()
        self.mt5 = MT5Bridge(self.db, login=settings.mt5_login, password=settings.mt5_password, server=settings.mt5_server,
                             path=settings.mt5_path, magic=settings.mt5_magic, deviation=settings.mt5_deviation,
                             mt5_module=mt5_module, allow_live_env=settings.mt5_mode == "live",
                             on_event=lambda kind, payload: self.hub.emit(kind, payload))
        saved_llm = self.db.kv_get("llm_config", {}) or {}
        self.analyst = AnalystAgent(
            saved_llm.get("anthropic_api_key") or settings.anthropic_api_key,
            saved_llm.get("anthropic_model") or settings.anthropic_model,
            settings.analyst_timeout_s,
            llm_base_url=saved_llm.get("base_url") or settings.llm_base_url,
            llm_api_key=saved_llm.get("api_key") or settings.llm_api_key,
            llm_model=saved_llm.get("model") or settings.llm_model,
        )
        self.agents = [ScoutAgent(), HunterAgent(), GuardianAgent(), ExecutionerAgent()]
        self.trades_taken = 0
        self.last_prices: dict[str, float] = {}
        auto_cfg = self.db.kv_get("auto_trading", None) or {}
        self.auto_futures: bool = bool(auto_cfg.get("futures", True))
        self.auto_options: bool = bool(auto_cfg.get("options", True))
        self.auto_options_lot: float = float(auto_cfg.get("options_lot", 0.10))
        self._last_opt_tick: float = 0.0
        from .options_engine import OptionsEngine
        self.options = OptionsEngine(self.db, self.binance)
        from .quant_strategies import STRATEGY_CATALOG
        saved_strats = self.db.kv_get("enabled_strategies", None)
        self.enabled_strategies: set[str] = set(saved_strats) if isinstance(saved_strats, list) else {s["id"] for s in STRATEGY_CATALOG}

    # ---------------------------------------------------------------- helpers used by agents
    def clock(self) -> float:
        if self.state.data_source == "demo":
            return float(self.feed.markets[INSTRUMENTS[0]].candles[-1]["time"])
        return time.time()

    def equity(self) -> float:
        if self.state.execution == "mt5":
            acc = self.mt5.last_health.get("account") or {}
            if acc.get("equity") is not None:
                return float(acc["equity"])
        return self.paper.equity()

    def balance(self) -> float:
        if self.state.execution == "mt5":
            acc = self.mt5.last_health.get("account") or {}
            if acc.get("balance") is not None:
                return float(acc["balance"])
        return round(self.paper.balance, 2)

    def open_trade_count(self) -> int:
        if self.state.execution == "mt5":
            return len([p for p in self.state.mt5_sync.get("positions", []) if p.get("quantpilot")])
        return len(self.paper.positions)

    def last_price(self, instrument: str) -> float:
        if self.state.data_source == "demo":
            return self.feed.last_price(instrument)
        if self.state.data_source == "binance":
            return self.last_prices.get(instrument) or self.binance.last_price(instrument)
        return self.last_prices.get(instrument) or self.feed.last_price(instrument)

    def toast(self, level: str, title: str, message: str) -> None:
        self.hub.emit("toast", {"level": level, "title": title, "message": message})

    def save_paper_state(self) -> None:
        if self.state.execution != "paper":
            return
        self.db.kv_set("paper_state", {
            "balance": round(self.paper.balance, 2),
            "positions": [p.model_dump() for p in self.paper.positions.values()],
        })

    def _restore_paper_state(self) -> None:
        saved = self.db.kv_get("paper_state", None)
        if not isinstance(saved, dict):
            return
        if "balance" in saved:
            self.paper.balance = float(saved["balance"])
        from .models import Position
        for raw in saved.get("positions", []):
            try:
                p = Position(**raw)
                self.paper.positions[p.id] = p
            except Exception:
                pass

    def on_trade_placed(self, ctx: CycleContext, *, venue: str, ticket: Optional[int], price: Optional[float], volume: Optional[float]) -> None:
        self.trades_taken += 1
        if venue == "paper":
            self.save_paper_state()
        setup = ctx.setup
        assert setup is not None
        title = f"Trade placed on MT5 · Ticket #{ticket}" if venue == "mt5" else "Paper trade opened"
        self.hub.emit("trade_placed", {"venue": venue, "ticket": ticket, "price": price, "volume": volume,
                                       "instrument": ctx.instrument, "direction": setup.direction, "signal_id": setup.signal_id,
                                       "first": self.trades_taken == 1})
        self.toast("success", title, f"{setup.direction} {volume} {ctx.instrument} @ {price}")

    def mode_label(self) -> str:
        if self.state.data_source == "binance":
            return "BINANCE PAPER"
        if self.state.execution == "mt5":
            return "MT5 DEMO" if self.mt5.account_mode() == "DEMO" else "MT5 LIVE"
        return "PAPER" if self.state.data_source == "mt5" else "DEMO"

    def kpis(self) -> dict:
        eq = self.equity()
        start = self.guardian_state.day_start_equity or eq
        trades = self.db.trades(500)
        wins = [t for t in trades if (t["pnl"] or 0) > 0]
        dd = max(0.0, (start - eq) / start * 100) if start else 0.0
        open_risk = self.paper.open_risk() if self.state.execution == "paper" else 0.0
        realized_pnl = round(self.paper.balance - self.paper.starting_balance, 2) if self.state.execution == "paper" else 0.0
        unrealized_pnl = round(sum(p.unrealized_pnl for p in self.paper.positions.values()), 2) if self.state.execution == "paper" else 0.0
        return {"equity": round(eq, 2), "balance": self.balance(), "today_pnl": round(eq - start, 2),
                "realized_pnl": realized_pnl, "unrealized_pnl": unrealized_pnl,
                "today_pnl_pct": round((eq - start) / start * 100, 3) if start else 0.0,
                "win_rate": round(len(wins) / len(trades) * 100, 1) if trades else 0.0, "trades": len(trades),
                "open_risk": open_risk, "open_risk_pct": round(open_risk / eq * 100, 2) if eq else 0.0,
                "drawdown_pct": round(dd, 3), "dd_limit_pct": self.rules.daily_drawdown_kill_pct,
                "kill_switch": self.guardian_state.kill_switch}

    def positions(self) -> list[dict]:
        if self.state.execution == "mt5":
            return self.state.mt5_sync.get("positions", [])
        return [p.model_dump() for p in self.paper.open_positions()]


class Orchestrator:
    """Runs the agent pipeline, the demo replay, and the MT5 health/sync loops."""

    def __init__(self, services: Services) -> None:
        self.svc = services
        self._tasks: list[asyncio.Task] = []
        self._mt5_was_ok: Optional[bool] = None

    # ---------------------------------------------------------------- lifecycle
    async def start(self) -> None:
        svc = self.svc
        svc.state.data_source = "binance"
        svc.state.execution = "paper"
        svc.state.banner = "Binance Futures Public API · Paper Trading Only (BTCUSDT & PAXGUSDT · QuantDesk Winners)"
        self._reset_day(force=True)
        self._tasks = [asyncio.create_task(self._cycle_loop(), name="cycle")]
        log.info("Orchestrator started (data=%s exec=%s analyst=%s)", svc.state.data_source, svc.state.execution, svc.analyst.mode)

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        await asyncio.to_thread(self.svc.mt5.shutdown)

    # ---------------------------------------------------------------- day handling
    def _reset_day(self, force: bool = False) -> None:
        svc = self.svc
        key = datetime.fromtimestamp(svc.clock(), tz=timezone.utc).strftime("%Y-%m-%d")
        gs = svc.guardian_state
        if force or key != gs.day_key:
            prev = gs.day_key
            gs.day_key = key
            gs.day_start_equity = svc.equity()
            if prev and not force:
                asyncio.get_running_loop().run_in_executor(None, self.write_review, prev)

    def write_review(self, day: str) -> str:
        svc = self.svc
        since = time.time() - 86400
        text = build_daily_review(svc.db.decisions_since(since), svc.db.trades_since(since), svc.analyst.client, svc.settings.anthropic_model)
        svc.db.save_review(day, text)
        svc.hub.emit("review", {"day": day, "text": text})
        return text

    # ---------------------------------------------------------------- pipeline
    def run_pipeline(self, instrument: str, pace: float = 0.0) -> CycleContext:
        """Run the 4-engine pipeline (Scout -> Hunter -> Guardian -> Executioner + DB Journal) for one instrument."""
        svc = self.svc
        ctx = CycleContext(instrument=instrument, cycle_id=uuid.uuid4().hex[:8], services=svc)
        svc.hub.emit("cycle_start", {"instrument": instrument, "cycle_id": ctx.cycle_id})
        for agent in svc.agents:
            if ctx.halted:
                break
            if agent.name == "Executioner" and not getattr(svc, "auto_futures", True):
                res = AgentResult(
                    agent=agent.name, status=AgentStatus.SKIP,
                    summary="Futures Auto-Trading is OFF (signal logged only).",
                )
                ctx.trace.append(res)
                svc.hub.emit("agent", {"instrument": instrument, "cycle_id": ctx.cycle_id, **res.model_dump()})
                break
            res = agent.run(ctx)
            svc.hub.emit("agent", {"instrument": instrument, "cycle_id": ctx.cycle_id, **res.model_dump()})
            if pace and ctx.setup is not None:
                time.sleep(pace)
        if ctx.setup is not None:
            outcome = ctx.outcome if ctx.outcome != "none" else "skipped"
            trace = [r.model_dump() for r in ctx.trace]
            journal_summary = next(
                (r.summary for r in reversed(ctx.trace) if r.status in (AgentStatus.VETO, AgentStatus.ERROR)), None
            )
            if outcome == "taken":
                journal_summary = next((r.summary for r in ctx.trace if r.agent == "Executioner"), "Trade taken")
            svc.db.log_decision(ctx.instrument, ctx.setup.signal_id, outcome, journal_summary or outcome, trace)
        summary = {
            "instrument": instrument, "cycle_id": ctx.cycle_id, "outcome": ctx.outcome, "ts": time.time(),
            "setup": ctx.setup.model_dump() if ctx.setup else None,
            "decision": ctx.decision.model_dump() if ctx.decision else None,
            "checks": ctx.checks, "levels": [lv.model_dump() for lv in ctx.levels],
            "trace": [r.model_dump() for r in ctx.trace], "execution": ctx.execution,
        }
        if ctx.setup is not None or instrument not in svc.state.last_cycle:
            svc.state.last_cycle[instrument] = summary
        else:  # keep the last interesting setup but refresh levels
            svc.state.last_cycle[instrument]["levels"] = summary["levels"]
        svc.hub.emit("cycle_end", summary)
        if ctx.outcome == "vetoed":
            veto = next((r for r in ctx.trace if r.status == AgentStatus.VETO), None)
            svc.toast("warning", f"AEGIS veto · {instrument}", veto.summary[:180] if veto else "Vetoed")
        return ctx

    def _handle_paper_events(self, instrument: str, events: list[dict]) -> None:
        svc = self.svc
        for ev in events:
            pos = ev["position"]
            if ev["type"] in ("sl", "stop", "tp2"):
                pos["venue"] = "paper"
                svc.db.record_trade(pos)
                from .expectancy_governor import record_trade
                record_trade(svc.db, instrument, str(pos.get("direction", "LONG")), float(pos.get("pnl") or 0.0))
            svc.save_paper_state()
            svc.hub.emit("position_event", {"instrument": instrument, **ev})
            title = {"tp1": "TP1 hit · 50% closed", "tp2": "TP2 hit · trade closed", "be": "Stop moved to break-even",
                     "sl": "Stop loss hit", "stop": ev.get("reason", "Stopped")}[ev["type"]]
            level = "success" if ev["type"] in ("tp1", "tp2") else ("info" if ev["type"] in ("be", "stop") else "error")
            svc.toast(level, title, f"{pos['instrument']} {pos['direction']} · realized ${pos['realized_pnl']:,.2f}")

    def broadcast_market(self, candles: dict[str, dict]) -> None:
        svc = self.svc
        for inst, c in candles.items():
            svc.last_prices[inst] = float(c["close"])
        svc.hub.emit("market", {
            "candles": candles, "kpis": svc.kpis(), "positions": svc.positions(),
            "equity_point": {"time": int(svc.clock()), "equity": svc.equity()},
            "session": session_info(datetime.fromtimestamp(svc.clock(), tz=timezone.utc)),
            "mode": svc.mode_label(),
        })

    async def _cycle_loop(self) -> None:
        svc = self.svc
        while True:
            try:
                if svc.state.paused:
                    await asyncio.sleep(0.5)
                    continue
                scenario = time.time() < svc.state.scenario_until
                if svc.state.data_source == "demo":
                    new = svc.feed.advance()
                    self._reset_day()
                    for inst, candle in new.items():
                        self._handle_paper_events(inst, svc.paper.on_candle(inst, candle))
                    self.broadcast_market(new)
                    for inst in INSTRUMENTS:
                        await asyncio.to_thread(self.run_pipeline, inst, 0.35)
                    svc.state.cycles += 1
                    await asyncio.sleep(0.9 if scenario else svc.settings.demo_cycle_seconds)
                elif svc.state.data_source == "binance":
                    await self._binance_cycle()
                    await asyncio.sleep(2.5)
                else:
                    await self._mt5_cycle()
                    await asyncio.sleep(2.0)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 - keep the desk alive
                log.exception("cycle loop error")
                svc.toast("error", "Cycle error", "An internal error occurred; the desk will retry automatically.")
                await asyncio.sleep(3)

    async def _binance_cycle(self) -> None:
        svc = self.svc
        live_candles: dict[str, dict] = {}
        closed_new: list[str] = []
        for inst in INSTRUMENTS:
            bars = await asyncio.to_thread(svc.binance.klines, inst, "5m", 3, 1.5)
            if len(bars) < 2:
                continue
            closed_bar = bars[-2]
            live_bar = bars[-1]
            live_candles[inst] = live_bar
            if closed_bar["time"] > svc.state.last_seen_bar.get(inst, 0):
                svc.state.last_seen_bar[inst] = closed_bar["time"]
                closed_new.append(inst)
                self._handle_paper_events(inst, svc.paper.on_candle(inst, closed_bar))
            else:
                # Update live unrealized PnL against forming Binance candle
                for pos in svc.paper.open_positions(inst):
                    pos.unrealized_pnl = round(svc.paper._pnl(pos, live_bar["close"], pos.volume), 2)
        self._reset_day()
        if live_candles:
            svc.paper.equity_curve.append({"time": int(time.time()), "equity": svc.equity()})
            if len(svc.paper.equity_curve) > 3000:
                svc.paper.equity_curve = svc.paper.equity_curve[-2500:]
            self.broadcast_market(live_candles)
        if svc.state.cycles == 0 and live_candles:
            closed_new = list(live_candles.keys())
        if closed_new:
            for inst in closed_new:
                await asyncio.to_thread(self.run_pipeline, inst, 0.0)
            svc.state.cycles += 1
        # Options Auto-Trading tick (every ~15s)
        now_t = time.time()
        if now_t - svc._last_opt_tick >= 15.0:
            svc._last_opt_tick = now_t
            opt_evs = await asyncio.to_thread(svc.options.auto_tick, svc.auto_options_lot, svc.auto_options)
            for ev in opt_evs:
                if ev["event"] == "opened":
                    svc.toast("info", f"Options Auto ({ev['bot_id']})", ev["action"])
                elif ev["event"] == "closed":
                    svc.toast("success" if ev["pnl"] >= 0 else "warning", f"Options {ev['reason']}", f"{ev['bot_id']} P&L: ${ev['pnl']:+.2f}")

    async def _mt5_cycle(self) -> None:
        svc = self.svc
        if not svc.mt5.connected:
            svc.state.data_source = "demo"
            svc.state.execution = "paper"
            svc.state.banner = "MT5 disconnected: switched to Demo mode automatically."
            svc.toast("error", "MT5 disconnected", "Switched to Demo/Paper mode. Re-open MetaTrader 5 to reconnect.")
            return
        new: dict[str, dict] = {}
        for inst in INSTRUMENTS:
            bars = await asyncio.to_thread(svc.mt5.rates, inst, "M5", 3)
            if not bars:
                continue
            last = bars[-1]
            if last["time"] > svc.state.last_seen_bar.get(inst, 0):
                svc.state.last_seen_bar[inst] = last["time"]
                new[inst] = last
        self._reset_day()
        for inst, candle in new.items():
            if svc.state.execution == "paper":
                self._handle_paper_events(inst, svc.paper.on_candle(inst, candle))
        if new:
            self.broadcast_market(new)
            for inst in new:
                await asyncio.to_thread(self.run_pipeline, inst, 0.0)
            svc.state.cycles += 1

    async def _mt5_health_loop(self) -> None:
        svc = self.svc
        while True:
            try:
                h = await asyncio.to_thread(svc.mt5.health)
                ok = bool(h.get("connected")) and not h["issues"]
                if self._mt5_was_ok is not None and ok != self._mt5_was_ok and svc.mt5.available:
                    if ok:
                        svc.toast("success", "MT5 ready", f"Connected to {(h.get('account') or {}).get('server', 'terminal')}.")
                    elif h["issues"]:
                        svc.toast("error", "MT5 check failed", h["issues"][0]["fix"])
                self._mt5_was_ok = ok
                svc.hub.emit("mt5_status", {**h, "mode": svc.mode_label()})
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                log.exception("mt5 health loop error")
            await asyncio.sleep(10)

    async def _mt5_sync_loop(self) -> None:
        svc = self.svc
        while True:
            try:
                if svc.mt5.connected:
                    if svc.state.execution == "mt5":
                        events = await asyncio.to_thread(svc.mt5.manage_positions)
                        for ev in events:
                            svc.toast("success" if ev["type"] == "tp1" else "info",
                                      "TP1 · 50% closed on MT5" if ev["type"] == "tp1" else "MT5 stop moved to break-even",
                                      f"Ticket #{ev['ticket']}")
                    snap = await asyncio.to_thread(svc.mt5.sync)
                    svc.state.mt5_sync = snap
                    svc.hub.emit("mt5_sync", snap)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                log.exception("mt5 sync loop error")
            await asyncio.sleep(2)

    # ---------------------------------------------------------------- actions
    def run_demo_scenario(self, instrument: Optional[str] = None) -> dict:
        """Plant a textbook sweep in the demo feed and speed up the replay so it plays out in ~30s."""
        svc = self.svc
        if svc.state.data_source != "demo":
            return {"ok": False, "message": "Demo scenarios run in Demo mode only."}
        if instrument is None:
            sess = session_for(svc.clock())
            instrument = "XAUUSD" if sess in svc.rules.allowed_sessions_xau else "BTCUSD"
        market = svc.feed.markets[instrument]
        if market.plan is not None:
            return {"ok": False, "message": "A sweep is already playing out. Watch the chart!"}
        from .indicators import to_frame

        df = to_frame(market.candles[-900:])
        levels = map_liquidity(df, instrument, svc.params)
        plan = market.force_scenario([(lv.side, lv.price) for lv in levels])
        if not plan:
            return {"ok": False, "message": "No suitable liquidity level near price right now; try again shortly."}
        # make sure the planted level is not on cooldown from earlier demo signals
        svc.guardian_state.recent_signals = {k: v for k, v in svc.guardian_state.recent_signals.items() if not k.startswith(instrument)}
        svc.state.scenario_until = time.time() + 40
        svc.toast("info", "Demo scenario armed", f"{instrument}: price will hunt the {plan['side']} at {plan['level']:.2f}.")
        return {"ok": True, "instrument": instrument, **plan}

    def engage_kill_switch(self, engaged: bool, close_all: bool) -> dict:
        svc = self.svc
        svc.guardian_state.kill_switch = engaged
        closed: list[Any] = []
        if engaged and close_all:
            prices = {s: svc.last_price(s) for s in INSTRUMENTS}
            for p in svc.paper.close_all(prices):
                d = p.model_dump()
                svc.db.record_trade(d)
                closed.append(d["id"])
            if svc.mt5.connected:
                closed += [r.ticket for r in svc.mt5.close_all_magic()]
        svc.hub.emit("kill_switch", {"engaged": engaged, "closed": closed})
        svc.toast("error" if engaged else "success", "KILL SWITCH ENGAGED" if engaged else "Kill switch released",
                  f"New orders blocked.{f' Closed {len(closed)} position(s).' if closed else ''}" if engaged else "AEGIS will accept new signals again.")
        return {"ok": True, "engaged": engaged, "closed": closed}


__all__ = ["Services", "Orchestrator", "RuntimeState", "PIPELINE_ORDER"]
