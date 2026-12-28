import sys
import unittest
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import ApiError, api
from terminal.analytics import Market
from terminal.providers import SampleProvider
from terminal.quality import DataError, split_like


def market(**edits):
    """The sample market with some tickers' bars passed through a function."""
    class Edited(SampleProvider):
        def bars(self, symbol):
            bars = super().bars(symbol)
            return edits[symbol](bars) if symbol in edits else bars
    return Market(Edited())


def scale_last(n, ratio):
    return lambda bars: bars[:-n] + [replace(b, open=b.open * ratio, high=b.high * ratio, low=b.low * ratio,
                                             close=b.close * ratio) for b in bars[-n:]]


def edit(i, **values):
    return lambda bars: [replace(b, **values) if b is bars[i] else b for b in bars]


class Quality(unittest.TestCase):
    def assertWithheld(self, reason, change):
        m = market(NVDA=change)
        self.assertEqual([x["symbol"] for x in m.quality["withheld"]], ["NVDA"])
        self.assertRegex(m.withheld["NVDA"], reason)
        self.assertEqual(m.as_of, "2026-12-24")
        self.assertEqual(m.breadth()["universe_size"], 39)
        self.assertEqual(m.breadth()["unchanged"], 0)
        for op in ("above", "below"):
            self.assertNotIn("NVDA", [q["symbol"] for q in m.screen("dist_sma50", op, 0)["results"]])
        with self.assertRaises(ApiError) as e:
            api(m, "/api/stock/NVDA", {})
        self.assertEqual(e.exception.status, 409)

    def test_sample_data_is_clean(self):
        self.assertEqual(market().quality, {"checked": 44, "withheld": [], "warnings": []})

    def test_withholds_unadjusted_split(self):
        self.assertWithheld("unadjusted 10-for-1 split", scale_last(5, 1 / 10))
        self.assertWithheld("unadjusted 3-for-2 split", scale_last(5, 2 / 3))
        self.assertWithheld("unadjusted 1-for-8 split", scale_last(5, 8))

    def test_split_ratios(self):
        self.assertEqual(split_like(100, 52), "2-for-1")
        self.assertEqual(split_like(100, 10.5), "10-for-1")
        self.assertIsNone(split_like(100, 80))
        self.assertIsNone(split_like(100, 136))

    def test_withholds_stale_or_early_ticker(self):
        self.assertWithheld("last price is from 2026-11-11, before", lambda b: b[:-30])
        self.assertWithheld("last price is from 2026-12-28, after", lambda b: b + [replace(b[-1], date="2026-12-28")])

    def test_withholds_missing_and_impossible_bars(self):
        self.assertWithheld("only 0 daily bars", lambda b: [])
        self.assertWithheld("only 2 daily bars", lambda b: b[-2:])
        self.assertWithheld("missing or zero", edit(-3, close=float("nan")))
        self.assertWithheld("missing or zero", edit(-3, volume=0))
        self.assertWithheld("outside the day's range", edit(-3, high=1.0))
        self.assertWithheld("out of order or repeated", lambda b: b + [b[-1]])

    def test_warns_but_keeps_big_move_and_gap(self):
        m = market(ORCL=scale_last(5, 1.36), JPM=lambda b: b[:-10] + b[-8:])
        self.assertEqual(m.quality["withheld"], [])
        self.assertEqual([x["symbol"] for x in m.quality["warnings"]], ["ORCL", "JPM"])
        self.assertIn("2 trading days missing", m.quality["warnings"][1]["reason"])

    def test_stops_when_an_index_etf_is_unusable(self):
        with self.assertRaisesRegex(DataError, "SPY is required: last price is from"):
            market(SPY=lambda b: b[:-1])


if __name__ == "__main__":
    unittest.main()
