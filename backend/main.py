"""QUANT PILOT API: REST + WebSocket streaming of live agent events.

Run:  python -m uvicorn backend.main:app --port 8000
Educational use only. Not financial advice. Trading involves risk of loss.
"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .agents import PIPELINE_ORDER
from .config import CONFIRM_PHRASE, INSTRUMENTS, settings
from .core.backtest import run_backtest
from .core.events import EventHub
from .core.indicators import session_info
from .core.orchestrator import Orchestrator, Services

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
log = logging.getLogger("quantpilot.api")

hub = EventHub()
services: Optional[Services] = None
orchestrator: Optional[Orchestrator] = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global services, orchestrator
    hub.bind(asyncio.get_running_loop())
    services = Services(settings, hub)
    orchestrator = Orchestrator(services)
    pump = asyncio.create_task(hub.pump())
    await orchestrator.start()
    log.info("QUANT PILOT ready · %r", settings)
    yield
    await orchestrator.stop()
    pump.cancel()


app = FastAPI(title="QUANT PILOT", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(Exception)
async def friendly_errors(_: Request, exc: Exception) -> JSONResponse:
    """Never leak stack traces to the UI."""
    log.exception("Unhandled API error")
    return JSONResponse(status_code=500, content={"ok": False, "message": "Something went wrong on the desk. It has been logged; please retry."})


def svc() -> Services:
    assert services is not None
    return services


def orch() -> Orchestrator:
    assert orchestrator is not None
    return orchestrator


# ============================================================ read endpoints
@app.get("/api/health")
async def health() -> dict:
    s = svc()
    return {"ok": True, "mode": s.mode_label(), "data_source": s.state.data_source, "execution": s.state.execution,
            "analyst": s.analyst.mode, "cycles": s.state.cycles, "ws_clients": len(hub.clients), "events_sent": hub.sent,
            "mt5_available": s.mt5.available, "mt5_connected": s.mt5.connected, "time": datetime.now(timezone.utc).isoformat()}


@app.get("/api/state")
async def state() -> dict:
    s = svc()
    return {
        "mode": s.mode_label(), "data_source": s.state.data_source, "execution": s.state.execution,
        "banner": s.state.banner, "analyst_mode": s.analyst.mode, "model": settings.anthropic_model,
        "instruments": list(INSTRUMENTS), "pipeline": PIPELINE_ORDER,
        "kpis": s.kpis(), "positions": s.positions(), "equity_curve": s.paper.equity_curve[-600:],
        "last_cycle": s.state.last_cycle,
        "session": session_info(datetime.fromtimestamp(s.clock(), tz=timezone.utc)),
        "rules": s.rules.to_dict(), "params": s.params.to_dict(),
        "mt5": s.mt5.last_health, "mt5_sync": s.state.mt5_sync, "confirm_phrase": CONFIRM_PHRASE,
        "kill_switch": s.guardian_state.kill_switch, "mt5_mode_env": settings.mt5_mode,
        "auto_trading": {"futures": s.auto_futures, "options": s.auto_options, "options_lot": s.auto_options_lot},
        "expectancy": __import__("backend.core.expectancy_governor", fromlist=["summary"]).summary(s.db),
    }


@app.get("/api/candles")
async def candles(instrument: str = "XAUUSD", interval: str = "5m", n: int = 400) -> dict:
    s = svc()
    if instrument not in INSTRUMENTS:
        return {"ok": False, "message": f"Unknown instrument {instrument}"}
    if interval not in {"5m", "15m", "1h", "4h", "1d"}:
        interval = "5m"
    n = max(50, min(n, 2000))
    if s.state.data_source == "binance":
        data = await asyncio.to_thread(s.binance.klines, instrument, interval, n, 1.5)
    elif s.state.data_source == "mt5" and s.mt5.connected:
        data = await asyncio.to_thread(s.mt5.rates, instrument, "M5", n)
    else:
        data = s.feed.candles(instrument, n)
    return {"ok": True, "instrument": instrument, "interval": interval, "candles": data, "last_cycle": s.state.last_cycle.get(instrument)}


@app.get("/api/journal")
async def journal(limit: int = 150, outcome: Optional[str] = None) -> dict:
    s = svc()
    return {"decisions": s.db.decisions(limit, outcome), "trades": s.db.trades(200), "reviews": s.db.reviews()}


@app.get("/api/strategies")
async def list_strategies() -> dict:
    from .core.quant_strategies import STRATEGY_CATALOG
    from .core.regime_engine import REGIME_STRATEGY_MAP, detect_regime
    s = svc()
    regimes: dict[str, dict] = {}
    for inst in INSTRUMENTS:
        if s.state.data_source == "binance":
            df4 = await asyncio.to_thread(s.binance.klines_df, inst, "4h", 250)
            regimes[inst] = detect_regime(df4)
        else:
            regimes[inst] = {"regime": "SIDEWAYS", "adx": 0.0, "ema50": 0.0, "ema200": 0.0, "trend_pct": 0.0}

    active_by_regime = set()
    for rinfo in regimes.values():
        active_by_regime |= REGIME_STRATEGY_MAP.get(rinfo["regime"], set())

    out = []
    for item in STRATEGY_CATALOG:
        out.append({
            **item,
            "enabled": item["id"] in s.enabled_strategies,
            "in_regime": item["id"] in active_by_regime,
        })
    return {
        "ok": True,
        "mode": s.mode_label(),
        "prices": {inst: s.last_price(inst) for inst in INSTRUMENTS},
        "regimes": regimes,
        "strategies": out,
    }


class StrategyToggleBody(BaseModel):
    id: str
    enabled: bool


@app.post("/api/strategies/toggle")
async def toggle_strategy(body: StrategyToggleBody) -> dict:
    from .core.quant_strategies import STRATEGY_CATALOG
    valid_ids = {x["id"] for x in STRATEGY_CATALOG}
    if body.id not in valid_ids:
        return {"ok": False, "message": f"Unknown strategy {body.id}"}
    s = svc()
    if body.enabled:
        s.enabled_strategies.add(body.id)
    else:
        s.enabled_strategies.discard(body.id)
    s.db.kv_set("enabled_strategies", sorted(s.enabled_strategies))
    return {"ok": True, "enabled": sorted(s.enabled_strategies)}


@app.get("/api/llm")
async def get_llm_config() -> dict:
    s = svc()
    saved = s.db.kv_get("llm_config", {}) or {}
    base_url = saved.get("base_url") or s.settings.llm_base_url
    provider = saved.get("provider") or ("openai_compat" if base_url else ("anthropic" if s.settings.anthropic_api_key else "mock"))
    return {
        "ok": True,
        "provider": provider,
        "base_url": base_url,
        "model": saved.get("model") or s.settings.llm_model or "xkiro",
        "api_key_set": bool(saved.get("api_key") or saved.get("anthropic_api_key") or s.settings.llm_api_key or s.settings.anthropic_api_key),
        "mode": s.analyst.mode,
    }


class LlmFetchBody(BaseModel):
    provider: str = "openai_compat"
    base_url: str = ""
    api_key: str = ""


@app.post("/api/llm/models")
async def fetch_llm_models(body: LlmFetchBody) -> dict:
    if body.provider == "anthropic":
        return {"ok": True, "models": ["claude-sonnet-4-20250514", "claude-3-7-sonnet-20250219", "claude-3-5-haiku-20241022"]}
    if body.provider == "mock":
        return {"ok": True, "models": ["rule-based-quantdesk"]}
    base = body.base_url.strip().rstrip("/")
    if not base:
        return {"ok": False, "models": [], "message": "Enter Base URL first (e.g. http://localhost:PORT/v1)"}
    s = svc()
    saved = s.db.kv_get("llm_config", {}) or {}
    key = body.api_key.strip() or saved.get("api_key") or s.settings.llm_api_key
    try:
        import requests
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        r = await asyncio.to_thread(requests.get, f"{base}/models", headers=headers, timeout=8)
        if r.status_code != 200:
            return {"ok": False, "models": [], "message": f"HTTP {r.status_code} from {base}/models"}
        data = r.json()
        raw_list = data.get("data", data) if isinstance(data, dict) else data
        models = sorted({m["id"] if isinstance(m, dict) and "id" in m else str(m) for m in raw_list}) if isinstance(raw_list, list) else []
        return {"ok": True, "models": models}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "models": [], "message": f"Failed to fetch models: {exc}"}


class LlmSaveBody(BaseModel):
    provider: str = "mock"
    base_url: str = ""
    api_key: str = ""
    model: str = "xkiro"


@app.put("/api/llm")
async def save_llm_config(body: LlmSaveBody) -> dict:
    from .agents.analyst import AnalystAgent
    s = svc()
    saved = s.db.kv_get("llm_config", {}) or {}
    if body.provider == "mock":
        cfg = {"provider": "mock", "base_url": "", "api_key": "", "model": "rule-based-quantdesk", "anthropic_api_key": "", "anthropic_model": s.settings.anthropic_model}
        s.db.kv_set("llm_config", cfg)
        s.analyst = AnalystAgent("", s.settings.anthropic_model, s.settings.analyst_timeout_s)
    elif body.provider == "anthropic":
        key = body.api_key.strip() or saved.get("anthropic_api_key") or s.settings.anthropic_api_key
        mdl = body.model.strip() or "claude-sonnet-4-20250514"
        cfg = {"provider": "anthropic", "base_url": "", "api_key": "", "model": mdl, "anthropic_api_key": key, "anthropic_model": mdl}
        s.db.kv_set("llm_config", cfg)
        s.analyst = AnalystAgent(key, mdl, s.settings.analyst_timeout_s)
    else:
        base = body.base_url.strip().rstrip("/")
        key = body.api_key.strip() or saved.get("api_key") or s.settings.llm_api_key
        mdl = body.model.strip() or "xkiro"
        cfg = {"provider": "openai_compat", "base_url": base, "api_key": key, "model": mdl, "anthropic_api_key": "", "anthropic_model": s.settings.anthropic_model}
        s.db.kv_set("llm_config", cfg)
        s.analyst = AnalystAgent("", s.settings.anthropic_model, s.settings.analyst_timeout_s, llm_base_url=base, llm_api_key=key, llm_model=mdl)
    # Update Analyst inside active agents list
    for idx, ag in enumerate(s.agents):
        if ag.name == "Analyst":
            s.agents[idx] = s.analyst
            break
    return {"ok": True, "mode": s.analyst.mode}


@app.get("/api/mt5/log")
async def mt5_log(limit: int = 100) -> dict:
    return {"log": svc().db.mt5_log(limit)}


# ============================================================ control endpoints
class ModeBody(BaseModel):
    data_source: Optional[str] = None
    execution: Optional[str] = None


@app.post("/api/mode")
async def set_mode(body: ModeBody) -> dict:
    s = svc()
    if body.execution == "mt5":
        h = await asyncio.to_thread(s.mt5.health)
        if not s.mt5.is_ready():
            fix = h["issues"][0]["fix"] if h.get("issues") else "Connect MetaTrader 5 first."
            return {"ok": False, "message": f"MT5 execution unavailable. {fix}"}
        s.state.execution, s.state.data_source = "mt5", "mt5"
    elif body.execution == "paper":
        s.state.execution = "paper"
    if body.data_source == "binance":
        s.state.data_source = "binance"
        s.state.execution = "paper"
    elif body.data_source == "demo":
        if s.state.execution == "mt5":
            return {"ok": False, "message": "MT5 execution needs MT5 data. Switch execution to Paper first."}
        s.state.data_source = "demo"
    elif body.data_source == "mt5":
        if not s.mt5.connected:
            return {"ok": False, "message": "MT5 is not connected: staying on Demo data."}
        s.state.data_source = "mt5"
    s.state.banner = None
    s.state.last_seen_bar.clear()
    s.guardian_state.day_start_equity = s.equity()
    hub.emit("mode", {"mode": s.mode_label(), "data_source": s.state.data_source, "execution": s.state.execution})
    return {"ok": True, "mode": s.mode_label(), "data_source": s.state.data_source, "execution": s.state.execution}


class SettingsBody(BaseModel):
    rules: dict[str, Any] = {}
    params: dict[str, Any] = {}
    validate_only: bool = False


@app.put("/api/settings")
async def update_settings(body: SettingsBody) -> dict:
    s = svc()
    errors = s.rules.validate(body.rules) if body.rules else []
    if body.params:
        p = body.params
        lo, hi = float(p.get("xau_min_depth_pips", s.params.xau_min_depth_pips)), float(p.get("xau_max_depth_pips", s.params.xau_max_depth_pips))
        if lo >= hi:
            errors.append("XAU minimum sweep depth must be below the maximum.")
        blo, bhi = float(p.get("btc_min_depth_pct", s.params.btc_min_depth_pct)), float(p.get("btc_max_depth_pct", s.params.btc_max_depth_pct))
        if blo >= bhi:
            errors.append("BTC minimum sweep depth must be below the maximum.")
        if float(p.get("displacement_mult", s.params.displacement_mult)) < 1.0:
            errors.append("Displacement multiplier must be at least 1.0x.")
        if float(p.get("tp1_rr", s.params.tp1_rr)) < s.rules.min_rr:
            errors.append(f"TP1 RR cannot be below the Guardian's minimum (1:{s.rules.min_rr:g}).")
    if errors or body.validate_only:
        return {"ok": not errors, "errors": errors}
    if body.rules:
        s.rules.update(body.rules)
        s.db.kv_set("rules", s.rules.to_dict())
    if body.params:
        s.params.update(body.params)
        s.db.kv_set("params", s.params.to_dict())
    hub.emit("settings", {"rules": s.rules.to_dict(), "params": s.params.to_dict()})
    return {"ok": True, "errors": [], "rules": s.rules.to_dict(), "params": s.params.to_dict()}


class KillBody(BaseModel):
    engaged: bool
    close_all: bool = False


@app.post("/api/kill")
async def kill(body: KillBody) -> dict:
    return await asyncio.to_thread(orch().engage_kill_switch, body.engaged, body.close_all)


class ScenarioBody(BaseModel):
    instrument: Optional[str] = None


@app.post("/api/demo/scenario")
async def demo_scenario(body: ScenarioBody) -> dict:
    return orch().run_demo_scenario(body.instrument)


@app.post("/api/paper/close/{pos_id}")
async def paper_close(pos_id: str) -> dict:
    s = svc()
    pos = s.paper.positions.get(pos_id)
    if not pos:
        return {"ok": False, "message": "Position not found (it may have just closed)."}
    s.paper._close(pos, s.last_price(pos.instrument), "Manual close", s.clock())
    d = pos.model_dump()
    s.db.record_trade(d)
    from .core.expectancy_governor import record_trade
    record_trade(s.db, pos.instrument, pos.direction, float(d.get("pnl") or 0.0))
    s.save_paper_state()
    hub.emit("position_event", {"instrument": pos.instrument, "type": "manual", "position": d})
    return {"ok": True, "position": d}


class PaperResetBody(BaseModel):
    starting_balance: float = 10000.0


@app.post("/api/paper/reset")
async def paper_reset(body: PaperResetBody) -> dict:
    bal = max(100.0, min(float(body.starting_balance), 10_000_000.0))
    s = svc()
    from .core.paper_engine import PaperEngine
    s.paper = PaperEngine(bal)
    s.guardian_state.day_start_equity = bal
    s.guardian_state.kill_switch = False
    s.db._exec("DELETE FROM trades")
    s.db.kv_set("paper_state", {"balance": bal, "positions": []})
    from .core.expectancy_governor import reset as reset_exp
    reset_exp(s.db)
    hub.emit("market", {
        "kpis": s.kpis(),
        "positions": [],
        "equity_point": {"time": int(time.time()), "equity": bal},
        "mode": s.mode_label(),
    })
    return {"ok": True, "balance": bal, "equity": bal}


class BacktestBody(BaseModel):
    instrument: str = "XAUUSD"
    days: int = 45
    seed: int = 42


@app.post("/api/backtest")
async def backtest(body: BacktestBody) -> dict:
    s = svc()
    if body.instrument not in INSTRUMENTS:
        return {"ok": False, "message": "Unknown instrument"}
    days = max(10, min(body.days, 180))

    def prog(x: float) -> None:
        hub.emit("backtest_progress", {"progress": round(x, 3)})

    res = await asyncio.to_thread(run_backtest, body.instrument, days, s.rules, s.params, settings.starting_balance, None, body.seed, prog)
    return {"ok": True, **res}


@app.post("/api/review")
async def review_now() -> dict:
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    text = await asyncio.to_thread(orch().write_review, day)
    return {"ok": True, "day": day, "text": text}


# ============================================================ BTC Options endpoints (Delta Exchange IV + Binance Futures)
def _opt_eng():
    return svc().options


class AutoTradingBody(BaseModel):
    futures: Optional[bool] = None
    options: Optional[bool] = None
    options_lot: Optional[float] = None


@app.get("/api/auto-trading")
async def get_auto_trading() -> dict:
    s = svc()
    return {"ok": True, "futures": s.auto_futures, "options": s.auto_options, "options_lot": s.auto_options_lot}


@app.post("/api/auto-trading")
async def set_auto_trading(body: AutoTradingBody) -> dict:
    s = svc()
    if body.futures is not None:
        s.auto_futures = bool(body.futures)
    if body.options is not None:
        s.auto_options = bool(body.options)
    if body.options_lot is not None:
        s.auto_options_lot = max(0.01, min(2.0, float(body.options_lot)))
    payload = {"futures": s.auto_futures, "options": s.auto_options, "options_lot": s.auto_options_lot}
    s.db.kv_set("auto_trading", payload)
    hub.emit("auto_trading", payload)
    return {"ok": True, **payload}


@app.get("/api/options/state")
async def options_state(bot_id: str = "bot_4h") -> dict:
    return await asyncio.to_thread(_opt_eng().state, bot_id)


class OptionExecuteBody(BaseModel):
    qty: float = 0.10
    bot_id: str = "bot_4h"


class OptionBotBody(BaseModel):
    bot_id: str = "bot_4h"


class OptionResetBody(BaseModel):
    starting_balance: float = 10000.0
    bot_id: str = "bot_4h"


@app.post("/api/options/execute")
async def options_execute(body: OptionExecuteBody) -> dict:
    return await asyncio.to_thread(_opt_eng().execute_paper, body.qty, body.bot_id)


@app.post("/api/options/close")
async def options_close(body: OptionBotBody) -> dict:
    return await asyncio.to_thread(_opt_eng().close_paper, body.bot_id)


@app.post("/api/options/reset")
async def options_reset(body: OptionResetBody) -> dict:
    return await asyncio.to_thread(_opt_eng().reset_paper, body.starting_balance, body.bot_id)


# ============================================================ MT5 endpoints
@app.get("/api/mt5/status")
async def mt5_status() -> dict:
    s = svc()
    return {**(await asyncio.to_thread(s.mt5.health)), "mode": s.mode_label()}


@app.get("/api/mt5/symbols")
async def mt5_symbols() -> dict:
    s = svc()
    return {"candidates": await asyncio.to_thread(s.mt5.detect_symbols), "mapping": s.mt5.symbol_map}


class SymbolMapBody(BaseModel):
    mapping: dict[str, str]


@app.put("/api/mt5/symbols")
async def mt5_set_symbols(body: SymbolMapBody) -> dict:
    s = svc()
    s.mt5.set_symbol_map(body.mapping)
    h = await asyncio.to_thread(s.mt5.health)
    return {"ok": True, "mapping": s.mt5.symbol_map, "symbols": h.get("symbols", {})}


class LiveBody(BaseModel):
    enable: bool
    phrase: str = ""


@app.post("/api/mt5/live")
async def mt5_live(body: LiveBody) -> dict:
    s = svc()
    if not body.enable:
        s.mt5.live_unlocked = False
        return {"ok": True, "live_unlocked": False, "message": "Live trading locked. DEMO ACCOUNT ONLY."}
    if settings.mt5_mode != "live":
        return {"ok": False, "live_unlocked": False,
                "message": "Live is hard-disabled: set MT5_MODE=live in .env and restart to allow unlocking."}
    if body.phrase.strip() != CONFIRM_PHRASE:
        return {"ok": False, "live_unlocked": False, "message": f'Type exactly "{CONFIRM_PHRASE}" to unlock live trading.'}
    s.mt5.live_unlocked = True
    s.toast("error", "LIVE TRADING UNLOCKED", "Orders may now be sent to a real-money account. Risk of loss is real.")
    return {"ok": True, "live_unlocked": True, "message": "Live trading unlocked for this session."}


class TestOrderBody(BaseModel):
    instrument: str = "XAUUSD"


@app.post("/api/mt5/test-order")
async def mt5_test_order(body: TestOrderBody) -> dict:
    s = svc()
    if not s.mt5.is_ready():
        h = s.mt5.last_health
        return {"ok": False, "message": h["issues"][0]["fix"] if h.get("issues") else "MT5 is not connected."}
    res = await asyncio.to_thread(s.mt5.send_test_order, body.instrument, 3.0)
    s.toast("success" if res.get("ok") else "error", "MT5 test order", res.get("message", ""))
    return res


@app.post("/api/mt5/close/{ticket}")
async def mt5_close(ticket: int) -> dict:
    res = await asyncio.to_thread(svc().mt5.close_position, ticket, None, "Manual close")
    return res.to_dict()


@app.post("/api/mt5/reconnect")
async def mt5_reconnect() -> dict:
    s = svc()
    await asyncio.to_thread(s.mt5.connect)
    return await asyncio.to_thread(s.mt5.health)


# ============================================================ websocket
@app.websocket("/ws")
async def ws(websocket: WebSocket) -> None:
    await websocket.accept()
    hub.clients.add(websocket)
    s = svc()
    await websocket.send_json({"type": "hello", "data": {"mode": s.mode_label(), "pipeline": PIPELINE_ORDER}})
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong", "data": {}})
    except WebSocketDisconnect:
        pass
    finally:
        hub.clients.discard(websocket)


# ============================================================ production static frontend
from pathlib import Path

_DIST_DIR = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _DIST_DIR.is_dir():
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    _assets_dir = _DIST_DIR / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = _DIST_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(_DIST_DIR / "index.html"))
