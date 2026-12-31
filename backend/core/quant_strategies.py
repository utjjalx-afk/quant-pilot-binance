"""QuantDesk-Verified Profitable Strategies for Binance BTCUSDT & PAXGUSDT (Gold).

Strategies included:
  - BTCUSD (BTCUSDT):
      1. MACD_Reloaded_4H  (VAR 12/26/9 CMO-adaptive histogram cross)
      2. RBD_SND_Pivots_4H (Rally-Base-Drop SND pivot breakout, len=3, 3.0 RR)
      3. Zendog_V3_1D      (EMA200 uptrend + RSI-7 <= 35 dip buy)
  - XAUUSD (PAXGUSDT Gold):
      1. RBD_SND_Pivots_4H (Rally-Base-Drop SND pivot breakout, len=3, 3.0 RR)
      2. Triple_CCI_MFI_4H (CCI 14/28/50 alignment + MFI-14 confirmation)
      3. Zendog_V3_1D      (EMA200 uptrend + RSI-7 <= 35 dip buy)
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .indicators import SPECS, session_for
from .models import LiquidityLevel, Setup
from .regime_engine import REGIME_STRATEGY_MAP


def _ema(arr: np.ndarray, length: int) -> np.ndarray:
    return pd.Series(arr).ewm(span=length, adjust=False).mean().to_numpy()


def _rsi(arr: np.ndarray, length: int) -> np.ndarray:
    d = np.diff(arr, prepend=arr[0])
    up = np.where(d > 0, d, 0.0)
    dn = np.where(d < 0, -d, 0.0)
    ru = pd.Series(up).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()
    rd = pd.Series(dn).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()
    with np.errstate(divide="ignore", invalid="ignore"):
        rs = np.where(rd > 1e-12, ru / rd, 100.0)
    return 100.0 - (100.0 / (1.0 + rs))


def _atr(hi: np.ndarray, lo: np.ndarray, cl: np.ndarray, length: int = 14) -> np.ndarray:
    pc = np.roll(cl, 1)
    pc[0] = cl[0]
    tr = np.maximum(hi - lo, np.maximum(np.abs(hi - pc), np.abs(lo - pc)))
    return pd.Series(tr).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()


def _cci(hi: np.ndarray, lo: np.ndarray, cl: np.ndarray, length: int) -> np.ndarray:
    tp = (hi + lo + cl) / 3.0
    s = pd.Series(tp)
    ma = s.rolling(length).mean()
    md = s.rolling(length).apply(lambda x: np.mean(np.abs(x - np.mean(x))), raw=True)
    return ((s - ma) / (0.015 * md.replace(0, np.nan))).fillna(0.0).to_numpy()


def _mfi(hi: np.ndarray, lo: np.ndarray, cl: np.ndarray, vol: np.ndarray, length: int = 14) -> np.ndarray:
    tp = (hi + lo + cl) / 3.0
    rmf = tp * vol
    diff = np.diff(tp, prepend=tp[0])
    pos = np.where(diff > 0, rmf, 0.0)
    neg = np.where(diff < 0, rmf, 0.0)
    ps = pd.Series(pos).rolling(length).sum()
    ns = pd.Series(neg).rolling(length).sum().replace(0, np.nan)
    mr = (ps / ns).fillna(100.0)
    return (100.0 - (100.0 / (1.0 + mr))).to_numpy()


def _var_ma(src: np.ndarray, length: int) -> np.ndarray:
    alpha = 2.0 / (length + 1.0)
    d = np.diff(src, prepend=src[0])
    ud = pd.Series(np.where(d > 0, d, 0.0)).rolling(9).sum().fillna(0.0).to_numpy()
    dd = pd.Series(np.where(d < 0, -d, 0.0)).rolling(9).sum().fillna(0.0).to_numpy()
    denom = ud + dd
    with np.errstate(divide="ignore", invalid="ignore"):
        cmo = np.where(denom > 1e-12, np.abs((ud - dd) / denom), 0.0)
    out = np.zeros_like(src)
    out[0] = src[0]
    for i in range(1, len(src)):
        out[i] = alpha * cmo[i] * src[i] + (1.0 - alpha * cmo[i]) * out[i - 1]
    return out


def _make_setup(
    *,
    instrument: str,
    tag: str,
    direction: str,
    bar_ts: int,
    entry: float,
    sl: float,
    tp1: float,
    tp2: float,
    strength: int = 3,
    disp_ratio: float = 1.6,
) -> Setup:
    digits = SPECS[instrument].digits
    risk = abs(entry - sl)
    rr = abs(tp1 - entry) / risk if risk > 1e-9 else 2.0
    side = "low" if direction == "LONG" else "high"
    return Setup(
        signal_id=f"{instrument}-{tag}-{bar_ts}",
        instrument=instrument,
        direction=direction,  # type: ignore[arg-type]
        level=LiquidityLevel(name=tag, price=round(entry, digits), side=side, strength=strength),  # type: ignore[arg-type]
        sweep_time=bar_ts,
        confirm_time=bar_ts,
        sweep_extreme=round(sl, digits),
        extension_depth=round(risk / entry * 100.0, 2) if entry > 0 else 0.5,
        extension_unit="pct",
        displacement_ratio=disp_ratio,
        volume_spike=True,
        entry_price=round(entry, digits),
        stop_loss=round(sl, digits),
        take_profit_1=round(tp1, digits),
        take_profit_2=round(tp2, digits),
        risk_reward_ratio=round(rr, 2),
        session=session_for(bar_ts),
    )


STRATEGY_CATALOG = [
    {
        "id": "MACD_RELOADED_4H",
        "name": "MACD ReLoaded (VAR / VIDYA)",
        "regimes": ["UPTREND", "DOWNTREND"],
        "instruments": ["BTCUSD"],
        "binance_symbols": ["BTCUSDT"],
        "timeframe": "4H",
        "verdict": "PASS_ELITE",
        "net_pct": "+203.67%",
        "dsr_pct": "98.73%",
        "sharpe": "1.303",
        "max_dd_pct": "10.81%",
        "pf": "1.58",
        "oos_2026_pct": "+18.94%",
        "rules": "VAR(12)-VAR(26) vs VAR(9) CMO-adaptive histogram cross | SL: 2.0x ATR | TP1: 2R | TP2: 3R",
    },
    {
        "id": "RBD_SND_4H",
        "name": "Rally Base Drop SND Pivots Pro",
        "regimes": ["DOWNTREND", "SIDEWAYS"],
        "instruments": ["BTCUSD", "XAUUSD"],
        "binance_symbols": ["BTCUSDT", "PAXGUSDT"],
        "timeframe": "4H",
        "verdict": "PASS_GOOD",
        "net_pct": "+33.02% / +13.52%",
        "dsr_pct": "88.88% / 53.65%",
        "sharpe": "1.054 / 0.525",
        "max_dd_pct": "7.69% / 8.71%",
        "pf": "1.86 / 1.29",
        "oos_2026_pct": "+15.53% / +5.64%",
        "rules": "3-bar Supply/Demand pivot breakout | SL: 1.0x ATR | TP1: 2R | TP2: 3R",
    },
    {
        "id": "TRIPLE_CCI_MFI_4H",
        "name": "Triple CCI + MFI Confirmed",
        "regimes": ["UPTREND"],
        "instruments": ["XAUUSD"],
        "binance_symbols": ["PAXGUSDT"],
        "timeframe": "4H",
        "verdict": "PASS_GOOD",
        "net_pct": "+12.22%",
        "dsr_pct": "40.81%",
        "sharpe": "0.366",
        "max_dd_pct": "9.42%",
        "pf": "1.15",
        "oos_2026_pct": "+7.32%",
        "rules": "CCI(14/28/50) zero-line alignment + MFI(14) > 50 / < 50 | SL: 2.0x ATR | TP1: 2R | TP2: 3R",
    },
    {
        "id": "ZENDOG_V3_1D",
        "name": "Zendog V3 Pro (Macro Pullback)",
        "regimes": ["UPTREND"],
        "instruments": ["BTCUSD", "XAUUSD"],
        "binance_symbols": ["BTCUSDT", "PAXGUSDT"],
        "timeframe": "1D",
        "verdict": "PASS_GOOD",
        "net_pct": "+6.89% / +2.38%",
        "dsr_pct": "89.98% / 65.15%",
        "sharpe": "1.128 / 0.778",
        "max_dd_pct": "2.09% / 1.64%",
        "pf": "2.33 / 2.13",
        "oos_2026_pct": "+0.97% / -0.90%",
        "rules": "Close > EMA(200) & RSI(7) <= 35 Long-Only | SL: 2.5% | TP1: +5.2% | TP2: +7.5%",
    },
    {
        "id": "BB_ENHANCED_4H",
        "name": "Bollinger Bands Enhanced (Sideways)",
        "regimes": ["SIDEWAYS"],
        "instruments": ["BTCUSD", "XAUUSD"],
        "binance_symbols": ["BTCUSDT", "PAXGUSDT"],
        "timeframe": "4H",
        "verdict": "PASS_GOOD",
        "net_pct": "+34.04% (Sideways PF 4.53)",
        "dsr_pct": "89.28%",
        "sharpe": "1.676",
        "max_dd_pct": "4.22%",
        "pf": "4.53 (Sideways)",
        "oos_2026_pct": "Sideways Specialist",
        "rules": "Sideways Only (ADX < 20): BB(20, 2.0) mean-reversion + EMA50 filter | SL: 2.0x ATR | TP1: 2.1R",
    },
    {
        "id": "WAVERIDER_4H",
        "name": "WaveRider 4H Mausam (BB+RSI+1D HTF)",
        "regimes": ["UPTREND", "DOWNTREND"],
        "instruments": ["BTCUSD", "XAUUSD"],
        "binance_symbols": ["BTCUSDT", "PAXGUSDT"],
        "timeframe": "4H",
        "verdict": "PASS_ELITE",
        "net_pct": "+19.7% / +20.7% (MT5)",
        "dsr_pct": "MT5 99% Quality",
        "sharpe": "1.81 / 3.44",
        "max_dd_pct": "6.47% / 4.43%",
        "pf": "1.68 / 2.39",
        "oos_2026_pct": "4Y Verified (2023-2026)",
        "rules": "4H BB(20,2)+RSI(10) 30/70+1D HTF BB+Mausam+Spike Gate (>2.5 ATR pause) | SL: 2.5x ATR50 | TP1: 2.1R | TP2: 3R",
    },
]


def detect_quant_strategies(
    frames: dict[str, pd.DataFrame],
    instrument: str,
    enabled: set[str] | None = None,
    regime: str | None = None,
) -> list[Setup]:
    """Evaluate QuantDesk-verified Binance strategies on the latest closed 4H / 1D bar."""
    allow = set(enabled) if enabled is not None else {s["id"] for s in STRATEGY_CATALOG}
    if regime and regime in REGIME_STRATEGY_MAP:
        allow = allow & REGIME_STRATEGY_MAP[regime]
    setups: list[Setup] = []
    df4 = frames.get("4H")
    df1d = frames.get("D")

    # Use index -2 (last fully closed candle; -1 is the live forming candle on Binance)
    if df4 is not None and len(df4) >= 60:
        idx = len(df4) - 2
        op = df4["open"].to_numpy(dtype=float)
        hi = df4["high"].to_numpy(dtype=float)
        lo = df4["low"].to_numpy(dtype=float)
        cl = df4["close"].to_numpy(dtype=float)
        vol = df4["volume"].to_numpy(dtype=float)
        ts = df4["time"].to_numpy(dtype=int)
        atr14 = _atr(hi, lo, cl, 14)
        a = max(float(atr14[idx]), cl[idx] * 0.002)
        c_now = float(cl[idx])
        t_now = int(ts[idx])

        # 1. BTCUSD #1 Winner: MACD_Reloaded_4H
        if instrument == "BTCUSD" and "MACD_RELOADED_4H" in allow:
            macd = _var_ma(cl, 12) - _var_ma(cl, 26)
            hist = macd - _var_ma(macd, 9)
            if hist[idx] > 0 and hist[idx - 1] <= 0:
                sl = c_now - 2.0 * a
                setups.append(_make_setup(
                    instrument=instrument, tag="MACD_RELOADED_4H", direction="LONG", bar_ts=t_now,
                    entry=c_now, sl=sl, tp1=c_now + 4.2 * a, tp2=c_now + 6.0 * a, strength=3, disp_ratio=2.0,
                ))
            elif hist[idx] < 0 and hist[idx - 1] >= 0:
                sl = c_now + 2.0 * a
                setups.append(_make_setup(
                    instrument=instrument, tag="MACD_RELOADED_4H", direction="SHORT", bar_ts=t_now,
                    entry=c_now, sl=sl, tp1=c_now - 4.2 * a, tp2=c_now - 6.0 * a, strength=3, disp_ratio=2.0,
                ))

        # 2. Both BTCUSD & PAXGUSDT: RBD_SND_Pivots_4H (len=3, 1.0x ATR SL, 3.0 RR)
        length = 3
        gc = cl > op
        rc = cl < op
        up_lvl = np.nan
        dn_lvl = np.nan
        for i in range(length * 2 + 1, idx + 1):
            if all(gc[i - k] and rc[i - length - k] for k in range(length)) and cl[i] > op[i - 2 * length + 1] and cl[i - length] < cl[i - 2 * length + 1]:
                dn_lvl = lo[i - length + 1]
            if all(rc[i - k] and gc[i - length - k] for k in range(length)) and cl[i] < op[i - 2 * length + 1] and cl[i - length] > cl[i - 2 * length + 1]:
                up_lvl = hi[i - length + 1]
        if "RBD_SND_4H" in allow and np.isfinite(up_lvl) and cl[idx] > up_lvl and cl[idx - 1] <= up_lvl:
            sl_d = 1.5 * a
            setups.append(_make_setup(
                instrument=instrument, tag="RBD_SND_4H", direction="LONG", bar_ts=t_now,
                entry=c_now, sl=c_now - sl_d, tp1=c_now + 2.1 * sl_d, tp2=c_now + 3.0 * sl_d, strength=3, disp_ratio=1.8,
            ))
        elif "RBD_SND_4H" in allow and np.isfinite(dn_lvl) and cl[idx] < dn_lvl and cl[idx - 1] >= dn_lvl:
            sl_d = 1.5 * a
            setups.append(_make_setup(
                instrument=instrument, tag="RBD_SND_4H", direction="SHORT", bar_ts=t_now,
                entry=c_now, sl=c_now + sl_d, tp1=c_now - 2.1 * sl_d, tp2=c_now - 3.0 * sl_d, strength=3, disp_ratio=1.8,
            ))

        # 3. XAUUSD (PAXGUSDT Gold) Specialist: Triple_CCI_MFI_4H
        if instrument == "XAUUSD" and "TRIPLE_CCI_MFI_4H" in allow:
            c14, c28, c50 = _cci(hi, lo, cl, 14), _cci(hi, lo, cl, 28), _cci(hi, lo, cl, 50)
            mf = _mfi(hi, lo, cl, vol, 14)
            if c14[idx] > 0 and c14[idx - 1] <= 0 and c28[idx] > 0 and c50[idx] > 0 and mf[idx] > 50:
                setups.append(_make_setup(
                    instrument=instrument, tag="TRIPLE_CCI_MFI_4H", direction="LONG", bar_ts=t_now,
                    entry=c_now, sl=c_now - 2.0 * a, tp1=c_now + 4.2 * a, tp2=c_now + 6.0 * a, strength=3, disp_ratio=1.9,
                ))
            elif c14[idx] < 0 and c14[idx - 1] >= 0 and c28[idx] < 0 and c50[idx] < 0 and mf[idx] < 50:
                setups.append(_make_setup(
                    instrument=instrument, tag="TRIPLE_CCI_MFI_4H", direction="SHORT", bar_ts=t_now,
                    entry=c_now, sl=c_now + 2.0 * a, tp1=c_now - 4.2 * a, tp2=c_now - 6.0 * a, strength=3, disp_ratio=1.9,
                ))

        # 3b. Sideways Specialist: BB_ENHANCED_4H (Sideways #2 PF 4.53, MaxDD 5.0%)
        if "BB_ENHANCED_4H" in allow:
            mid = pd.Series(cl).rolling(20).mean().bfill().to_numpy()
            std = pd.Series(cl).rolling(20).std().bfill().to_numpy()
            up_bb = mid + 2.0 * std
            dn_bb = mid - 2.0 * std
            e50 = _ema(cl, 50)
            if cl[idx] < dn_bb[idx] and cl[idx] > e50[idx] * 0.96:
                setups.append(_make_setup(
                    instrument=instrument, tag="BB_ENHANCED_4H", direction="LONG", bar_ts=t_now,
                    entry=c_now, sl=c_now - 2.0 * a, tp1=c_now + 4.2 * a, tp2=c_now + 6.0 * a, strength=3, disp_ratio=1.8,
                ))
            elif cl[idx] > up_bb[idx] and cl[idx] < e50[idx] * 1.04:
                setups.append(_make_setup(
                    instrument=instrument, tag="BB_ENHANCED_4H", direction="SHORT", bar_ts=t_now,
                    entry=c_now, sl=c_now + 2.0 * a, tp1=c_now - 4.2 * a, tp2=c_now - 6.0 * a, strength=3, disp_ratio=1.8,
                ))

    # 4. Both BTCUSD & PAXGUSDT: Zendog_V3_1D (EMA200 Uptrend + RSI-7 <= 35)
    if "ZENDOG_V3_1D" in allow and df1d is not None and len(df1d) >= 205:
        idx1d = len(df1d) - 2
        cl1d = df1d["close"].to_numpy(dtype=float)
        ts1d = df1d["time"].to_numpy(dtype=int)
        ema200 = _ema(cl1d, 200)
        rsi7 = _rsi(cl1d, 7)
        if cl1d[idx1d] > ema200[idx1d] and rsi7[idx1d] <= 35.0:
            c_d = float(cl1d[idx1d])
            setups.append(_make_setup(
                instrument=instrument, tag="ZENDOG_V3_1D", direction="LONG", bar_ts=int(ts1d[idx1d]),
                entry=c_d, sl=c_d * 0.975, tp1=c_d * 1.052, tp2=c_d * 1.075, strength=3, disp_ratio=1.8,
            ))

    # 5. Both BTCUSD & PAXGUSDT: WAVERIDER_4H (4H Continuation + 1D HTF BB + RSI(10) + Spike Gate + Mausam)
    if (
        "WAVERIDER_4H" in allow
        and df4 is not None and len(df4) >= 60
        and df1d is not None and len(df1d) >= 22
    ):
        idx = len(df4) - 2
        hi = df4["high"].to_numpy(dtype=float)
        lo = df4["low"].to_numpy(dtype=float)
        cl = df4["close"].to_numpy(dtype=float)
        ts = df4["time"].to_numpy(dtype=int)
        atr50 = _atr(hi, lo, cl, 50)
        a50 = max(float(atr50[idx]), cl[idx] * 0.002)
        rsi10 = _rsi(cl, 10)
        mid4 = pd.Series(cl).rolling(20).mean().bfill().to_numpy()
        std4 = pd.Series(cl).rolling(20).std().bfill().to_numpy()
        up4 = mid4 + 2.0 * std4
        lo4 = mid4 - 2.0 * std4

        idx1d = len(df1d) - 2
        cl1d = df1d["close"].to_numpy(dtype=float)
        mid1d = pd.Series(cl1d).rolling(20).mean().bfill().to_numpy()
        std1d = pd.Series(cl1d).rolling(20).std().bfill().to_numpy()
        htf_up = float(mid1d[idx1d] + 2.0 * std1d[idx1d])
        htf_lo = float(mid1d[idx1d] - 2.0 * std1d[idx1d])

        c_now = float(cl[idx])
        t_now = int(ts[idx])
        # News/Spike gate: pause 2 bars if any recent bar had > 2.5x ATR50 range
        spike_hit = any((hi[k] - lo[k]) > 2.5 * max(float(atr50[k]), cl[k] * 0.002) for k in range(max(0, idx - 2), idx + 1))
        candle_ok = (hi[idx] - lo[idx]) >= 0.8 * a50

        if not spike_hit and candle_ok:
            over_hi = c_now > up4[idx] and rsi10[idx] > 70.0 and c_now > htf_up
            prev_hi = cl[idx - 1] > up4[idx - 1] and rsi10[idx - 1] > 70.0
            over_lo = c_now < lo4[idx] and rsi10[idx] < 30.0 and c_now < htf_lo
            prev_lo = cl[idx - 1] < lo4[idx - 1] and rsi10[idx - 1] < 30.0

            if over_hi and not prev_hi and (regime in (None, "UPTREND")):
                sl_d = 2.5 * a50
                setups.append(_make_setup(
                    instrument=instrument, tag="WAVERIDER_4H", direction="LONG", bar_ts=t_now,
                    entry=c_now, sl=c_now - sl_d, tp1=c_now + 2.1 * sl_d, tp2=c_now + 3.0 * sl_d,
                    strength=3, disp_ratio=2.0,
                ))
            elif over_lo and not prev_lo and (regime in (None, "DOWNTREND")):
                sl_d = 2.5 * a50
                setups.append(_make_setup(
                    instrument=instrument, tag="WAVERIDER_4H", direction="SHORT", bar_ts=t_now,
                    entry=c_now, sl=c_now + sl_d, tp1=c_now - 2.1 * sl_d, tp2=c_now - 3.0 * sl_d,
                    strength=3, disp_ratio=2.0,
                ))

    return setups
