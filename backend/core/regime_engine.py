"""Market Regime ('Mausam') Engine: classifies 4H market into UPTREND, DOWNTREND, or SIDEWAYS.

Uses EMA(50), EMA(200), and ADX(14) on closed 4H candles so the 7-agent pipeline
automatically selects only the strategies suited for the current market regime.
"""
from __future__ import annotations

from typing import Literal
import numpy as np
import pandas as pd

RegimeType = Literal["UPTREND", "DOWNTREND", "SIDEWAYS"]


def _adx(hi: np.ndarray, lo: np.ndarray, cl: np.ndarray, length: int = 14) -> np.ndarray:
    up_move = np.diff(hi, prepend=hi[0])
    dn_move = -np.diff(lo, prepend=lo[0])
    plus_dm = np.where((up_move > dn_move) & (up_move > 0), up_move, 0.0)
    minus_dm = np.where((dn_move > up_move) & (dn_move > 0), dn_move, 0.0)

    pc = np.roll(cl, 1)
    pc[0] = cl[0]
    tr = np.maximum(hi - lo, np.maximum(np.abs(hi - pc), np.abs(lo - pc)))

    atr_s = pd.Series(tr).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()
    p_s = pd.Series(plus_dm).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()
    m_s = pd.Series(minus_dm).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()

    with np.errstate(divide="ignore", invalid="ignore"):
        p_di = np.where(atr_s > 1e-12, 100.0 * p_s / atr_s, 0.0)
        m_di = np.where(atr_s > 1e-12, 100.0 * m_s / atr_s, 0.0)
        dx = np.where((p_di + m_di) > 1e-12, 100.0 * np.abs(p_di - m_di) / (p_di + m_di), 0.0)
    return pd.Series(dx).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()


def detect_regime(df4: pd.DataFrame | None) -> dict:
    """Return current 4H market regime + diagnostic metrics."""
    if df4 is None or len(df4) < 60:
        return {"regime": "SIDEWAYS", "adx": 0.0, "ema50": 0.0, "ema200": 0.0, "trend_pct": 0.0}

    hi = df4["high"].to_numpy(dtype=float)
    lo = df4["low"].to_numpy(dtype=float)
    cl = df4["close"].to_numpy(dtype=float)
    idx = len(cl) - 2

    ema50 = pd.Series(cl).ewm(span=50, adjust=False).mean().to_numpy()
    ema200 = pd.Series(cl).ewm(span=200, adjust=False).mean().to_numpy()
    adx14 = _adx(hi, lo, cl, 14)

    c = float(cl[idx])
    e50 = float(ema50[idx])
    e200 = float(ema200[idx])
    adx_val = float(adx14[idx])
    trend_pct = ((e50 - e200) / e200 * 100.0) if e200 > 0 else 0.0

    if adx_val >= 20.0 and c > e200 and e50 > e200:
        regime: RegimeType = "UPTREND"
    elif adx_val >= 20.0 and c < e200 and e50 < e200:
        regime = "DOWNTREND"
    else:
        regime = "SIDEWAYS"

    return {
        "regime": regime,
        "adx": round(adx_val, 1),
        "ema50": round(e50, 2),
        "ema200": round(e200, 2),
        "trend_pct": round(trend_pct, 2),
    }


REGIME_STRATEGY_MAP: dict[str, set[str]] = {
    "UPTREND": {"MACD_RELOADED_4H", "TRIPLE_CCI_MFI_4H", "ZENDOG_V3_1D", "WAVERIDER_4H"},
    "DOWNTREND": {"RBD_SND_4H", "MACD_RELOADED_4H", "WAVERIDER_4H"},
    "SIDEWAYS": {"BB_ENHANCED_4H", "RBD_SND_4H"},
}
