"""Live Binance USD-M Futures Public API market data feed (no API key required).

Maps Quant Pilot instruments:
  - BTCUSD -> BTCUSDT (Binance Futures)
  - XAUUSD -> PAXGUSDT (Binance Futures Gold)
"""
from __future__ import annotations

import logging
import time
from typing import Optional

import pandas as pd
import requests

log = logging.getLogger("quantpilot.binance")

SYMBOL_MAP: dict[str, str] = {
    "BTCUSD": "BTCUSDT",
    "XAUUSD": "PAXGUSDT",
}

ENDPOINTS = [
    ("https://fapi.binance.com", "/fapi/v1/klines", "/fapi/v1/ticker/price"),
    ("https://api.binance.com", "/api/v3/klines", "/api/v3/ticker/price"),
    ("https://data-api.binance.vision", "/api/v3/klines", "/api/v3/ticker/price"),
]


class BinanceFeed:
    """Fetches and caches live Binance Futures klines + ticker prices (with Spot fallback)."""

    def __init__(self) -> None:
        self._session = requests.Session()
        self._session.headers.update({"User-Agent": "QuantPilot-BinanceFutures/1.0"})
        self._cache: dict[tuple[str, str, str], tuple[float, list[dict]]] = {}
        self._prices: dict[str, float] = {}

    def _get(self, kind: str, params: dict) -> Optional[dict | list]:
        for base, klines_path, price_path in ENDPOINTS:
            path = klines_path if kind == "klines" else price_path
            try:
                r = self._session.get(f"{base}{path}", params=params, timeout=8)
                if r.status_code == 200:
                    return r.json()
            except Exception as exc:  # noqa: BLE001
                log.debug("Binance request %s%s failed: %s", base, path, exc)
        return None

    def klines(self, instrument: str, interval: str = "5m", limit: int = 250, ttl_s: float = 10.0) -> list[dict]:
        """Return OHLCV list[{time, open, high, low, close, volume}] in UTC seconds."""
        key = (instrument, interval, "hist" if limit > 10 else "tick")
        now = time.time()
        if key in self._cache:
            ts, cached = self._cache[key]
            if now - ts < ttl_s and len(cached) >= min(limit, 50):
                return cached[-limit:] if len(cached) > limit else cached

        sym = SYMBOL_MAP.get(instrument, instrument)
        raw = self._get("klines", {"symbol": sym, "interval": interval, "limit": limit})
        if not isinstance(raw, list) or not raw:
            return self._cache.get(key, (0.0, []))[1]

        candles = [
            {
                "time": int(row[0] // 1000),
                "open": float(row[1]),
                "high": float(row[2]),
                "low": float(row[3]),
                "close": float(row[4]),
                "volume": float(row[5]),
            }
            for row in raw
        ]
        self._cache[key] = (now, candles)
        if candles:
            self._prices[instrument] = candles[-1]["close"]
        return candles

    def klines_df(self, instrument: str, interval: str = "4h", limit: int = 250, ttl_s: float = 15.0) -> pd.DataFrame:
        candles = self.klines(instrument, interval=interval, limit=limit, ttl_s=ttl_s)
        if not candles:
            return pd.DataFrame(columns=["time", "open", "high", "low", "close", "volume"])
        df = pd.DataFrame(candles)
        df.index = pd.to_datetime(df["time"], unit="s", utc=True)
        return df[["time", "open", "high", "low", "close", "volume"]]

    def last_price(self, instrument: str) -> float:
        sym = SYMBOL_MAP.get(instrument, instrument)
        data = self._get("price", {"symbol": sym})
        if isinstance(data, dict) and "price" in data:
            p = float(data["price"])
            self._prices[instrument] = p
            return p
        return self._prices.get(instrument, 0.0)
