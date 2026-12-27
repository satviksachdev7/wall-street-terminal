import json
import math
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from statistics import fmean

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import ApiError, api, make_handler
from terminal.analytics import FIELDS, INDEXES, Market, gauge_label, scale, sma
from terminal.providers import Bar, DataProvider, Instrument, SampleProvider

M = Market(SampleProvider())


class SampleData(unittest.TestCase):
    def test_shape(self):
        self.assertEqual(len(M.instruments), 44)
        self.assertEqual(len(M.stocks), 40)
        self.assertTrue(set(INDEXES) <= set(M.instruments))
        dates = [b.date for b in M.data["SPY"]]
        self.assertEqual(dates, sorted(set(dates)))
        for s, bars in M.data.items():
            self.assertEqual([b.date for b in bars], dates, s)
            for b in bars:
                self.assertTrue(0 < b.low <= min(b.open, b.close) <= max(b.open, b.close) <= b.high, (s, b))
                self.assertGreater(b.volume, 0)


class Analytics(unittest.TestCase):
    def test_sma(self):
        self.assertEqual(sma([1, 2, 3, 4], 2), [None, 1.5, 2.5, 3.5])
        close = [b.close for b in M.data["AAPL"]]
        self.assertAlmostEqual(M.avg["AAPL"][200][-1], fmean(close[-200:]), places=6)

    def test_scale_and_labels(self):
        self.assertEqual([scale(x, -5, 5) for x in (-9, -5, 0, 5, 9)], [0, 0, 50, 100, 100])
        self.assertEqual([gauge_label(x) for x in (0, 24, 25, 45, 55, 75, 100)],
                         ["Risk-off", "Risk-off", "Cautious", "Neutral", "Constructive", "Risk-on", "Risk-on"])

    def test_breadth_recomputed_from_raw_bars(self):
        b = M.breadth()
        for row in b["above"]:
            n = row["average"]
            count = sum(M.data[s][-1].close > fmean(x.close for x in M.data[s][-n:]) for s in M.stocks)
            self.assertEqual(row["count"], count)
            self.assertAlmostEqual(row["pct"], count / 40 * 100, places=1)
        self.assertEqual(b["advancers"] + b["decliners"] + b["unchanged"], 40)

    def test_gauge_is_weighted_sum(self):
        g = M.risk_gauge()
        self.assertEqual(sum(c["weight"] for c in g["components"]), 100)
        total = sum(c["score"] * c["weight"] / 100 for c in g["components"])
        self.assertAlmostEqual(total, g["score_exact"], delta=.06)
        self.assertEqual(g["score"], round(g["score_exact"]))

    def test_screener_agrees_with_breadth_and_partitions(self):
        above = M.screen("dist_sma50", "above", 0)
        self.assertEqual(above["count"], M.breadth()["above"][1]["count"])
        for f in FIELDS:
            hi, lo = M.screen(f, "above", 1), M.screen(f, "below", 1)
            self.assertFalse({q["symbol"] for q in hi["results"]} & {q["symbol"] for q in lo["results"]})
            self.assertLessEqual(hi["count"] + lo["count"], 40)
        for q in M.screen("volume", "above", 20)["results"]:
            self.assertGreater(q["volume"], 20e6)

    def test_levels(self):
        d = M.stock("MSFT")
        for lv in d["levels"]:
            self.assertAlmostEqual(lv["distance_pct"], (d["quote"]["price"] / lv["level"] - 1) * 100, delta=.02)

    def test_cpi_is_year_over_year(self):
        raw = dict(next(m for m in M.provider.macro() if m.id == "CPIAUCSL").points)
        cpi = next(m for m in M.macro()["series"] if m["id"] == "CPIAUCSL")
        self.assertAlmostEqual(cpi["value"], (raw["2026-11-01"] / raw["2025-11-01"] - 1) * 100, places=2)

    def test_short_history_provider(self):
        """Any DataProvider works, including one too young for a 200-day average."""
        class Tiny(DataProvider):
            def instruments(self):
                return [Instrument(s, s, "ETF", "etf") for s in INDEXES] + [Instrument("NEW", "New", "Tech", "stock")]

            def bars(self, symbol):
                return [Bar(f"2026-01-{i:02d}", 10 + i, 11 + i, 9 + i, 10 + i, 1000) for i in range(1, 29)]

            def macro(self):
                return []
        m = Market(Tiny())
        self.assertIsNone(m.stock("NEW")["levels"][2]["level"])
        self.assertEqual(m.screen("dist_sma200", "above", 0)["count"], 0)
        json.dumps([m.overview(), m.breadth()], allow_nan=False)


class Http(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(M))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def status(self, path):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            return opener.open(f"http://127.0.0.1:{self.server.server_port}{path}").status
        except urllib.error.HTTPError as e:
            e.close()
            return e.code

    def test_routes(self):
        for p in ("/", "/app.js", "/style.css", "/api/meta", "/api/overview", "/api/breadth", "/api/macro",
                  "/api/stock/aapl", "/api/quotes?symbols=AAPL,ZZZ", "/api/screener?field=chg_1d&op=below&value=-1"):
            self.assertEqual(self.status(p), 200, p)
        for p in ("/api/stock/ZZZ", "/api/nope", "/../app.py", "/data/sample/bars.csv"):
            self.assertEqual(self.status(p), 404, p)
        for q in ("", "?field=price&op=above&value=1", "?field=volume&op=x&value=1",
                  "?field=volume&op=above&value=abc", "?field=volume&op=above&value=nan"):
            self.assertEqual(self.status("/api/screener" + q), 400, q)

    def test_quotes_reports_unknown(self):
        r = api(M, "/api/quotes", {"symbols": ["aapl, zzz,AAPL"]})
        self.assertEqual(([q["symbol"] for q in r["quotes"]], r["unknown"]), (["AAPL"], ["ZZZ"]))
        self.assertRaises(ApiError, api, M, "/api/quotes", {})


if __name__ == "__main__":
    unittest.main()
