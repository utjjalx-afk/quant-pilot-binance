"""Quant Pilot Options Engine: APEX DELTA 2-Bot Meta-Router (4H_Base & 1D_Pure) + Quant Pilot Regime Engine.

Data Sources (No API key required):
  1. Binance USD-M Futures Public API (BTCUSDT 4H / 1D candles & spot/futures price)
  2. Delta Exchange India Public API (live BTC options chain & ATM Implied Volatility)
"""
from __future__ import annotations

import logging
import math
import time
from datetime import datetime, timezone
from typing import Any

import numpy as np
import pandas as pd
import requests

from .regime_engine import detect_regime

log = logging.getLogger("quantpilot.options")

DELTA_TICKERS_URL = "https://api.india.delta.exchange/v2/tickers"

BOTS: dict[str, dict[str, Any]] = {
    "bot_4h": {
        "id": "bot_4h",
        "name": "Bot 1: 4H_Base (Plan B v2 + Session)",
        "short": "4H_Base",
        "tf": "4h",
        "use_session": True,
        "badge": "5Y PF 1.28 · Net +56.5% · MaxDD 10.2% · +Regime PF 2.03",
    },
    "bot_1d": {
        "id": "bot_1d",
        "name": "Bot 2: 1D_Pure (00:00 UTC Close-Only)",
        "short": "1D_Pure",
        "tf": "1d",
        "use_session": False,
        "badge": "5Y PF 1.70 · Net +90.1% · MaxDD 7.1% · OOS26 PF 2.52",
    },
}


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def bs_price(spot: float, strike: float, t_years: float, vol: float, opt_type: str = "C", r: float = 0.0) -> float:
    """Black-Scholes European option price in USD."""
    if t_years <= 1e-6 or vol <= 1e-6 or spot <= 0 or strike <= 0:
        return max(0.0, spot - strike) if opt_type == "C" else max(0.0, strike - spot)
    sqt = math.sqrt(t_years)
    d1 = (math.log(spot / strike) + (r + 0.5 * vol * vol) * t_years) / (vol * sqt)
    d2 = d1 - vol * sqt
    if opt_type == "C":
        return spot * _norm_cdf(d1) - strike * math.exp(-r * t_years) * _norm_cdf(d2)
    return strike * math.exp(-r * t_years) * _norm_cdf(-d2) - spot * _norm_cdf(-d1)


def delta_fee(spot: float, premium: float, qty: float) -> float:
    return min(0.0003 * spot, 0.125 * max(premium, 0.0)) * qty


def _efficiency_ratio(cl: np.ndarray, length: int = 21) -> float:
    if len(cl) <= length:
        return 0.0
    net = abs(float(cl[-1] - cl[-1 - length]))
    tot = float(np.sum(np.abs(np.diff(cl[-length - 1:]))))
    return net / tot if tot > 1e-12 else 0.0


def _atr(hi: np.ndarray, lo: np.ndarray, cl: np.ndarray, length: int = 14) -> np.ndarray:
    pc = np.roll(cl, 1)
    pc[0] = cl[0]
    tr = np.maximum(hi - lo, np.maximum(np.abs(hi - pc), np.abs(lo - pc)))
    return pd.Series(tr).ewm(alpha=1.0 / length, adjust=False).mean().to_numpy()


def _session_allows(strat: str, ts_utc: datetime) -> bool:
    hr = ts_utc.hour
    if hr in (20, 0):
        return False
    if strat in ("3_Bear_Call_Downtrend_Pro", "4_Put_Spread_Uptrend_Pro") and hr not in (8, 12, 16):
        return False
    return True


class OptionsEngine:
    """Live BTC Options 2-Bot Meta-Router (4H_Base & 1D_Pure) backed by Delta IV + Binance Futures."""

    def __init__(self, db: Any, binance_feed: Any) -> None:
        self.db = db
        self.binance = binance_feed
        self._iv_cache: tuple[float, dict[str, Any]] = (0.0, {})
        self._session = requests.Session()
        self._session.headers.update({"User-Agent": "QuantPilot-Options/1.0"})

    def fetch_delta_iv(self, spot: float, fallback_iv: float, target_dte: float = 7.0) -> dict[str, Any]:
        """Fetch live ATM IV from Delta Exchange India Public API, pinned to ~7DTE expiry."""
        now = time.time()
        if now - self._iv_cache[0] < 5.0 and self._iv_cache[1]:
            return self._iv_cache[1]

        try:
            r = self._session.get(
                DELTA_TICKERS_URL,
                params={"contract_types": "call_options,put_options", "underlying_asset_symbols": "BTC"},
                timeout=6,
            )
            if r.status_code == 200:
                rows = r.json().get("result") or []
                now_ts = time.time()
                by_exp: dict[str, list[tuple[float, float, str]]] = {}
                for row in rows:
                    sym = str(row.get("symbol") or "")
                    parts = sym.split("-")
                    if len(parts) < 4:
                        continue
                    try:
                        strike = float(parts[2])
                        exp_str = parts[3]
                        iv = float((row.get("quotes") or {}).get("mark_iv") or 0.0)
                    except (TypeError, ValueError):
                        continue
                    if iv <= 0.05 or iv > 3.5 or strike <= 0:
                        continue
                    by_exp.setdefault(exp_str, []).append((abs(strike - spot), iv, sym))

                if by_exp:
                    best_exp = None
                    best_diff = 1e9
                    for exp_str, items in by_exp.items():
                        if len(items) < 4:
                            continue
                        try:
                            dd, mm, yy = int(exp_str[0:2]), int(exp_str[2:4]), 2000 + int(exp_str[4:6])
                            exp_dt = pd.Timestamp(year=yy, month=mm, day=dd, hour=12)
                            dte = (exp_dt.timestamp() - now_ts) / 86400.0
                            if dte >= 1.5:
                                diff = abs(dte - target_dte)
                                if diff < best_diff:
                                    best_diff = diff
                                    best_exp = (exp_str, dte, items)
                        except Exception:
                            continue
                    if best_exp is None:
                        exp_str, items = max(by_exp.items(), key=lambda kv: len(kv[1]))
                        best_exp = (exp_str, target_dte, items)

                    exp_str, dte, items = best_exp
                    items.sort(key=lambda x: x[0])
                    atm_ivs = [x[1] for x in items[:8]]
                    med_iv = float(np.median(atm_ivs))

                    # Build IV Smile (for selected ~7DTE expiry)
                    smile_map: dict[float, dict[str, float]] = {}
                    for _, iv_v, sym_v in items:
                        sp = sym_v.split("-")
                        if len(sp) < 3:
                            continue
                        try:
                            k_val = float(sp[2])
                        except ValueError:
                            continue
                        if spot * 0.80 <= k_val <= spot * 1.20:
                            entry_s = smile_map.setdefault(k_val, {"strike": k_val})
                            if sp[0] == "C":
                                entry_s["call_iv"] = round(iv_v * 100.0, 2)
                            elif sp[0] == "P":
                                entry_s["put_iv"] = round(iv_v * 100.0, 2)
                    smile = [smile_map[k] for k in sorted(smile_map.keys())]

                    # Build IV Term Structure across expiries <= 70 DTE
                    term_structure = []
                    for e_str, e_items in by_exp.items():
                        if len(e_items) < 4:
                            continue
                        try:
                            dd, mm, yy = int(e_str[0:2]), int(e_str[2:4]), 2000 + int(e_str[4:6])
                            e_dt = pd.Timestamp(year=yy, month=mm, day=dd, hour=12)
                            e_dte = (e_dt.timestamp() - now_ts) / 86400.0
                        except Exception:
                            continue
                        if 0.3 <= e_dte <= 70.0:
                            e_sorted = sorted(e_items, key=lambda x: x[0])
                            e_iv = float(np.median([x[1] for x in e_sorted[:6]]))
                            term_structure.append({"exp": e_str, "dte": round(e_dte, 1), "iv": round(e_iv * 100.0, 2)})
                    term_structure.sort(key=lambda x: x["dte"])

                    sigma_7d = med_iv * math.sqrt(7.0 / 365.0)
                    expected_move = {
                        "dte": 7,
                        "atm_iv": round(med_iv * 100.0, 2),
                        "move_pct": round(sigma_7d * 100.0, 2),
                        "move_usd": round(spot * sigma_7d, 0),
                        "sd1_lo": round(spot * (1.0 - sigma_7d), 0),
                        "sd1_hi": round(spot * (1.0 + sigma_7d), 0),
                        "sd2_lo": round(spot * (1.0 - 2.0 * sigma_7d), 0),
                        "sd2_hi": round(spot * (1.0 + 2.0 * sigma_7d), 0),
                    }

                    info = {
                        "iv": round(med_iv, 4),
                        "source": "delta_exchange_india",
                        "expiry": exp_str,
                        "dte": round(dte, 1),
                        "contracts_scanned": len(rows),
                        "iv_suite": {
                            "smile": smile,
                            "term_structure": term_structure,
                            "expected_move": expected_move,
                        },
                    }
                    self._iv_cache = (now, info)
                    return info
        except Exception as exc:  # noqa: BLE001
            log.debug("Delta IV fetch failed: %s", exc)

        return {
            "iv": round(fallback_iv, 4),
            "source": "rv30_fallback",
            "expiry": "7D-SYNTH",
            "dte": 7.0,
            "contracts_scanned": 0,
        }

    def _journal_key(self, bot_id: str) -> str:
        return "options_journal" if bot_id == "bot_4h" else f"options_journal_{bot_id}"

    def _load_journal(self, bot_id: str = "bot_4h") -> dict[str, Any]:
        j = self.db.kv_get(self._journal_key(bot_id), None)
        if isinstance(j, dict):
            return j
        return {"capital": 10000.0, "open_pos": None, "closed": []}

    def _save_journal(self, j: dict[str, Any], bot_id: str = "bot_4h") -> None:
        self.db.kv_set(self._journal_key(bot_id), j)

    def _compute_signal(self, bot_id: str = "bot_4h") -> dict[str, Any]:
        cfg = BOTS.get(bot_id, BOTS["bot_4h"])
        tf = cfg["tf"]
        df = self.binance.klines_df("BTCUSD", interval=tf, limit=250, ttl_s=15.0)
        if df.empty or len(df) < 60:
            return {"ok": False, "message": f"Waiting for Binance Futures {tf.upper()} candles..."}

        reg = detect_regime(df)
        hi = df["high"].to_numpy(float)
        lo = df["low"].to_numpy(float)
        cl = df["close"].to_numpy(float)
        live_spot = float(self.binance.last_price("BTCUSD") or 0.0)
        spot = live_spot if live_spot > 0 else float(cl[-1])

        bars_per_year = 365 * (6 if tf == "4h" else 1)
        rv_win = 180 if tf == "4h" else 30
        rets = np.diff(np.log(np.maximum(cl, 1e-9)))
        rv30 = float(np.std(rets[-rv_win:]) * math.sqrt(bars_per_year)) if len(rets) >= 30 else 0.50
        atr14 = _atr(hi, lo, cl, 14)
        atr50 = _atr(hi, lo, cl, 50)
        er21 = _efficiency_ratio(cl, 21)
        hv = (rv30 >= 0.60) or (float(atr14[-1]) > 1.25 * float(atr50[-1]))

        iv_info = self.fetch_delta_iv(spot, rv30, target_dte=7.0)
        iv = float(iv_info["iv"])
        regime = reg["regime"]
        adxv = float(reg["adx"])
        t_yr = 7.0 / 365.0

        play: dict[str, Any] | None = None
        if regime == "UPTREND" and 0.35 <= iv <= 0.85:
            ks = round(spot * 0.96 / 500) * 500
            kl = round(spot * 0.92 / 500) * 500
            cr_1btc = max(bs_price(spot, ks, t_yr, iv, "P") - bs_price(spot, kl, t_yr, iv, "P"), 0.0)
            max_loss_1btc = max((ks - kl) - cr_1btc, 500.0)
            play = {
                "strat": "4_Put_Spread_Uptrend_Pro",
                "label": "Bull Put Credit Spread (7D)",
                "direction": "BULLISH",
                "action": f"SELL 7D {ks:,.0f}P / BUY {kl:,.0f}P",
                "legs": [{"side": "SELL", "type": "P", "strike": ks}, {"side": "BUY", "type": "P", "strike": kl}],
                "credit_per_btc": round(cr_1btc, 2),
                "max_loss_per_btc": round(max_loss_1btc, 2),
                "tp_rule": "65% of credit",
                "sl_rule": "1.75x credit",
                "hold_days": 7,
            }
        elif regime == "DOWNTREND" and 0.30 <= iv <= 0.85:
            ks = math.floor(spot / 1000.0) * 1000.0
            kl = ks + 5000.0
            cr_1btc = max(bs_price(spot, ks, t_yr, iv, "C") - bs_price(spot, kl, t_yr, iv, "C"), 0.0)
            max_loss_1btc = max((kl - ks) - cr_1btc, 500.0)
            play = {
                "strat": "3_Bear_Call_Downtrend_Pro",
                "label": "Bear Call Credit Spread (7D)",
                "direction": "BEARISH",
                "action": f"SELL 7D {ks:,.0f}C / BUY {kl:,.0f}C",
                "legs": [{"side": "SELL", "type": "C", "strike": ks}, {"side": "BUY", "type": "C", "strike": kl}],
                "credit_per_btc": round(cr_1btc, 2),
                "max_loss_per_btc": round(max_loss_1btc, 2),
                "tp_rule": "70% of credit",
                "sl_rule": "1.35x credit",
                "hold_days": 7,
            }
        elif hv and adxv < 22.0 and er21 < 0.20:
            ps = round(spot * 0.93 / 500) * 500
            pl = round(spot * 0.89 / 500) * 500
            cs = round(spot * 1.07 / 500) * 500
            cl_k = round(spot * 1.11 / 500) * 500
            cr_1btc = max(
                (bs_price(spot, ps, t_yr, iv, "P") - bs_price(spot, pl, t_yr, iv, "P"))
                + (bs_price(spot, cs, t_yr, iv, "C") - bs_price(spot, cl_k, t_yr, iv, "C")),
                0.0,
            )
            wing = max(ps - pl, cl_k - cs)
            max_loss_1btc = max(wing - cr_1btc, 500.0)
            play = {
                "strat": "8_OOTB_VRP_Skew_Condor",
                "label": "VRP Iron Condor (7D)",
                "direction": "NEUTRAL",
                "action": f"SELL 7D {ps:,.0f}P/{cs:,.0f}C (wings {pl:,.0f}P/{cl_k:,.0f}C)",
                "legs": [
                    {"side": "SELL", "type": "P", "strike": ps},
                    {"side": "BUY", "type": "P", "strike": pl},
                    {"side": "SELL", "type": "C", "strike": cs},
                    {"side": "BUY", "type": "C", "strike": cl_k},
                ],
                "credit_per_btc": round(cr_1btc, 2),
                "max_loss_per_btc": round(max_loss_1btc, 2),
                "tp_rule": "55% of credit",
                "sl_rule": "1.60x credit",
                "hold_days": 7,
            }

        session_ok = True
        if play and cfg["use_session"]:
            session_ok = _session_allows(play["strat"], datetime.now(timezone.utc))

        return {
            "ok": True,
            "bot_id": cfg["id"],
            "tf": tf,
            "spot": round(spot, 2),
            "iv": round(iv, 4),
            "rv30": round(rv30, 4),
            "vrp": round(iv - rv30, 4),
            "er21": round(er21, 3),
            "session_ok": session_ok,
            "iv_info": iv_info,
            "regime": reg,
            "play": play,
        }

    def _mark_open_pos(self, pos: dict[str, Any], spot: float, iv: float) -> dict[str, Any]:
        elapsed_days = max(0.0, (time.time() - float(pos["opened_at"])) / 86400.0)
        rem_t = max(0.0005, (float(pos["hold_days"]) - elapsed_days) / 365.0)
        qty = float(pos["qty"])
        net_val_1btc = 0.0
        for leg in pos["legs"]:
            p = bs_price(spot, float(leg["strike"]), rem_t, iv, leg["type"])
            net_val_1btc += p if leg["side"] == "SELL" else -p
        close_cost = net_val_1btc * qty
        entry_credit = float(pos["credit_usd"])
        fees = float(pos["entry_fee"]) + delta_fee(spot, abs(net_val_1btc), qty)
        unr = round(entry_credit - close_cost - fees, 2)
        return {**pos, "mark_cost": round(close_cost, 2), "unrealized_pnl": unr, "dte_left": round(rem_t * 365.0, 2)}

    def state(self, bot_id: str = "bot_4h") -> dict[str, Any]:
        if bot_id not in BOTS:
            bot_id = "bot_4h"
        sig = self._compute_signal(bot_id)
        j = self._load_journal(bot_id)
        open_pos = j.get("open_pos")
        if open_pos and sig.get("ok"):
            open_pos = self._mark_open_pos(open_pos, sig["spot"], sig["iv"])
        closed = j.get("closed") or []
        realized = round(sum(float(t.get("pnl") or 0.0) for t in closed), 2)
        cap = float(j.get("capital") or 10000.0)
        unr = float(open_pos.get("unrealized_pnl") or 0.0) if open_pos else 0.0

        bots_summary = []
        for bid, cfg in BOTS.items():
            bj = self._load_journal(bid)
            bclosed = bj.get("closed") or []
            breal = round(sum(float(t.get("pnl") or 0.0) for t in bclosed), 2)
            bcap = float(bj.get("capital") or 10000.0)
            b_open = bj.get("open_pos")
            if bid == bot_id:
                bunr = unr
            elif b_open and sig.get("ok"):
                bunr = float(self._mark_open_pos(b_open, sig["spot"], sig["iv"])["unrealized_pnl"])
            else:
                bunr = 0.0
            bots_summary.append({
                **cfg,
                "equity": round(bcap + breal + bunr, 2),
                "realized_pnl": breal,
                "unrealized_pnl": round(bunr, 2),
                "has_open": b_open is not None,
                "closed_count": len(bclosed),
            })

        return {
            "ok": True,
            "bot_id": bot_id,
            "bots": bots_summary,
            "market": sig,
            "account": {
                "capital": round(cap, 2),
                "realized_pnl": realized,
                "unrealized_pnl": round(unr, 2),
                "equity": round(cap + realized + unr, 2),
                "closed_count": len(closed),
            },
            "open_pos": open_pos,
            "closed": closed[:40],
        }

    def execute_paper(self, qty: float = 0.10, bot_id: str = "bot_4h") -> dict[str, Any]:
        if bot_id not in BOTS:
            bot_id = "bot_4h"
        j = self._load_journal(bot_id)
        if j.get("open_pos") is not None:
            return {"ok": False, "message": "An option position is already open for this bot. Close it first."}
        sig = self._compute_signal(bot_id)
        if not sig.get("ok") or not sig.get("play"):
            return {"ok": False, "message": "No active Options setup right now (Regime/IV filter is in WAIT)."}
        qty = max(0.01, min(float(qty), 2.0))
        play = sig["play"]
        credit_usd = round(play["credit_per_btc"] * qty, 2)
        entry_fee = round(delta_fee(sig["spot"], play["credit_per_btc"], qty), 2)
        pos = {
            "id": f"OPT-{bot_id.upper()}-{int(time.time())}",
            "bot_id": bot_id,
            "strat": play["strat"],
            "label": play["label"],
            "direction": play["direction"],
            "action": play["action"],
            "legs": play["legs"],
            "qty": qty,
            "entry_spot": sig["spot"],
            "entry_iv": sig["iv"],
            "credit_usd": credit_usd,
            "max_loss_usd": round(play["max_loss_per_btc"] * qty, 2),
            "entry_fee": entry_fee,
            "tp_rule": play["tp_rule"],
            "sl_rule": play["sl_rule"],
            "hold_days": play["hold_days"],
            "opened_at": time.time(),
        }
        j["open_pos"] = pos
        self._save_journal(j, bot_id)
        return {"ok": True, "position": pos}

    def close_paper(self, bot_id: str = "bot_4h") -> dict[str, Any]:
        if bot_id not in BOTS:
            bot_id = "bot_4h"
        j = self._load_journal(bot_id)
        open_pos = j.get("open_pos")
        if not open_pos:
            return {"ok": False, "message": "No open option position."}
        sig = self._compute_signal(bot_id)
        spot = sig.get("spot") or float(open_pos["entry_spot"])
        iv = sig.get("iv") or float(open_pos["entry_iv"])
        marked = self._mark_open_pos(open_pos, spot, iv)
        trade = {
            **marked,
            "exit_spot": spot,
            "exit_iv": iv,
            "closed_at": time.time(),
            "pnl": marked["unrealized_pnl"],
            "reason": "Manual Close",
        }
        j["open_pos"] = None
        j["closed"] = [trade] + (j.get("closed") or [])
        self._save_journal(j, bot_id)
        return {"ok": True, "trade": trade}

    def reset_paper(self, capital: float = 10000.0, bot_id: str = "bot_4h") -> dict[str, Any]:
        if bot_id not in BOTS:
            bot_id = "bot_4h"
        j = {"capital": max(100.0, float(capital)), "open_pos": None, "closed": []}
        self._save_journal(j, bot_id)
        return {"ok": True, "capital": j["capital"]}

    def auto_tick(self, qty: float = 0.10, allow_entry: bool = True) -> list[dict[str, Any]]:
        """Evaluate TP/SL/Expiry exits and auto-enter new Option plays for both 4H_Base and 1D_Pure."""
        events: list[dict[str, Any]] = []
        tp_map = {"4_Put_Spread_Uptrend_Pro": 0.65, "3_Bear_Call_Downtrend_Pro": 0.70, "8_OOTB_VRP_Skew_Condor": 0.55}
        sl_map = {"4_Put_Spread_Uptrend_Pro": 1.75, "3_Bear_Call_Downtrend_Pro": 1.35, "8_OOTB_VRP_Skew_Condor": 1.60}

        for bid, cfg in BOTS.items():
            sig = self._compute_signal(bid)
            if not sig.get("ok"):
                continue
            j = self._load_journal(bid)
            open_pos = j.get("open_pos")
            if open_pos is not None:
                marked = self._mark_open_pos(open_pos, sig["spot"], sig["iv"])
                credit = float(open_pos.get("credit_usd") or 0.0)
                strat = str(open_pos.get("strat") or "")
                tp_target = credit * tp_map.get(strat, 0.65)
                sl_limit = -credit * sl_map.get(strat, 1.50)
                unr = float(marked["unrealized_pnl"])
                peak_pnl = max(float(open_pos.get("peak_pnl") or unr), unr)
                profit_locked = bool(open_pos.get("be_locked") or (credit > 0 and peak_pnl >= credit * 0.35))
                effective_sl = max(0.0, round(peak_pnl * 0.60, 2)) if profit_locked else sl_limit
                if (
                    round(peak_pnl, 2) != open_pos.get("peak_pnl")
                    or profit_locked != open_pos.get("be_locked")
                    or (profit_locked and effective_sl != open_pos.get("profit_lock_usd"))
                ):
                    open_pos["peak_pnl"] = round(peak_pnl, 2)
                    open_pos["be_locked"] = profit_locked
                    if profit_locked:
                        open_pos["profit_lock_usd"] = effective_sl
                    j["open_pos"] = open_pos
                    self._save_journal(j, bid)

                regime_now = str((sig.get("regime") or {}).get("regime") or "")
                regime_flip = bool(regime_now) and (
                    (strat == "3_Bear_Call_Downtrend_Pro" and regime_now != "DOWNTREND")
                    or (strat == "4_Put_Spread_Uptrend_Pro" and regime_now != "UPTREND")
                )

                reason = None
                if unr >= tp_target and credit > 0:
                    reason = "Auto TP"
                elif regime_flip:
                    reason = "Regime Flip Exit"
                elif unr <= effective_sl and credit > 0:
                    reason = "Trailing Profit Lock Exit" if profit_locked else "Auto SL"
                elif float(marked["dte_left"]) <= 0.05:
                    reason = "Auto Expiry"
                if reason:
                    trade = {
                        **marked,
                        "exit_spot": sig["spot"],
                        "exit_iv": sig["iv"],
                        "closed_at": time.time(),
                        "pnl": unr,
                        "reason": reason,
                    }
                    j["open_pos"] = None
                    j["closed"] = [trade] + (j.get("closed") or [])
                    self._save_journal(j, bid)
                    events.append({"bot_id": bid, "event": "closed", "reason": reason, "pnl": unr})
            elif allow_entry and sig.get("play"):
                if cfg["use_session"] and not sig.get("session_ok", True):
                    continue
                res = self.execute_paper(qty=qty, bot_id=bid)
                if res.get("ok"):
                    events.append({"bot_id": bid, "event": "opened", "action": res["position"]["action"]})
        return events
