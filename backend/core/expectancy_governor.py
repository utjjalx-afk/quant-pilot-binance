"""20-Trade Rolling Expectancy Governor (ported from NEXUS).

Tracks the last 20 closed trades per instrument + direction (e.g. BTCUSD_LONG).
If rolling average P&L is negative (with >= min_trades), blocks new entries
on that side (EXPECTANCY_OFF) until reset or recovery.
"""
from __future__ import annotations

from typing import Any

KV_KEY = "rolling_expectancy"


def _load(db: Any) -> dict[str, list[float]]:
    data = db.kv_get(KV_KEY, {})
    return data if isinstance(data, dict) else {}


def record_trade(db: Any, instrument: str, direction: str, pnl: float) -> None:
    """Append a closed trade's P&L to the 20-trade rolling window."""
    key = f"{instrument.strip().upper()}_{direction.strip().upper()}"
    data = _load(db)
    hist = list(data.get(key) or [])
    hist.append(round(float(pnl), 2))
    data[key] = hist[-20:]
    db.kv_set(KV_KEY, data)


def check_expectancy(db: Any, instrument: str, direction: str, min_trades: int = 5) -> tuple[bool, float, int, str]:
    """Return (passed, avg_pnl, count, detail)."""
    key = f"{instrument.strip().upper()}_{direction.strip().upper()}"
    data = _load(db)
    hist = list(data.get(key) or [])
    n = len(hist)
    if n == 0:
        return True, 0.0, 0, f"{key}: no history yet (ACTIVE)"
    avg = round(sum(hist) / n, 2)
    if n >= min_trades and avg < 0.0:
        return False, avg, n, f"{key} last {n} trades avg ${avg:.2f} < $0 (EXPECTANCY_OFF)"
    return True, avg, n, f"{key} last {n} trades avg ${avg:+.2f} (ACTIVE)"


def summary(db: Any, min_trades: int = 5) -> dict[str, dict[str, Any]]:
    data = _load(db)
    out: dict[str, dict[str, Any]] = {}
    for key, hist in data.items():
        n = len(hist)
        avg = round(sum(hist) / n, 2) if n else 0.0
        wins = sum(1 for x in hist if x > 0)
        wr = round(wins / n * 100.0, 1) if n else 0.0
        off = n >= min_trades and avg < 0.0
        out[key] = {
            "trades": n,
            "win_rate": wr,
            "avg_pnl": avg,
            "status": "EXPECTANCY_OFF" if off else "ACTIVE",
        }
    return out


def reset(db: Any) -> None:
    db.kv_set(KV_KEY, {})
