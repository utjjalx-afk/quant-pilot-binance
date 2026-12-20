import numpy as np
import pandas as pd

from backend.agents.analyst import mock_decision
from backend.core.binance_feed import BinanceFeed, SYMBOL_MAP
from backend.core.paper_engine import PaperEngine
from backend.core.quant_strategies import detect_quant_strategies


def test_binance_symbol_map():
    assert SYMBOL_MAP["BTCUSD"] == "BTCUSDT"
    assert SYMBOL_MAP["XAUUSD"] == "PAXGUSDT"


def test_binance_live_klines_and_strategies():
    feed = BinanceFeed()
    for inst in ("BTCUSD", "XAUUSD"):
        df4 = feed.klines_df(inst, "4h", 250)
        df1d = feed.klines_df(inst, "1d", 250)
        assert len(df4) >= 200
        assert len(df1d) >= 200
        setups = detect_quant_strategies({"4H": df4, "D": df1d}, inst)
        for s in setups:
            dec = mock_decision(s)
            assert dec.confidence_score >= 8
            assert dec.bias != "NO_TRADE"


def test_quant_strategies_synthetic_zendog_and_paper_engine():
    n = 215
    ts = np.arange(n) * 86400 + 1700000000
    # Uptrend with a sharp dip at the end so EMA200 < close and RSI7 <= 35
    cl = np.linspace(30000.0, 50000.0, n)
    cl[-4:] = [49500.0, 48200.0, 46800.0, 47000.0]
    df1d = pd.DataFrame({
        "time": ts,
        "open": cl * 0.998,
        "high": cl * 1.005,
        "low": cl * 0.995,
        "close": cl,
        "volume": np.full(n, 1000.0),
    })
    df1d.index = pd.to_datetime(df1d["time"], unit="s", utc=True)
    setups = detect_quant_strategies({"4H": None, "D": df1d}, "BTCUSD")
    assert any(s.level.name == "ZENDOG_V3_1D" and s.direction == "LONG" for s in setups)

    s = setups[0]
    dec = mock_decision(s)
    assert dec.confidence_score >= 8

    pe = PaperEngine(10000.0)
    pos = pe.open(
        signal_id=s.signal_id, instrument="BTCUSD", direction="LONG",
        volume=0.05, price=s.entry_price, sl=s.stop_loss, tp1=s.take_profit_1, tp2=s.take_profit_2,
    )
    assert pos.id in pe.positions
    evs = pe.on_candle("BTCUSD", {"time": ts[-1] + 86400, "open": s.entry_price, "high": s.take_profit_2 + 10, "low": s.entry_price, "close": s.take_profit_2})
    assert any(e["type"] == "tp2" for e in evs)
    assert pe.balance > 10000.0
