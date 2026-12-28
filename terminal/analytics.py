"""Pure calculations on top of a DataProvider. No I/O and no HTTP here."""
import math

from terminal.quality import DataError, check

INDEXES = ("SPY", "QQQ", "IWM", "DIA")
AVERAGES = (20, 50, 200)
YEAR = 252  # trading days

# Screener rules: field -> (label, unit)
FIELDS = {
    "dist_sma20": ("Price vs 20-day average", "%"),
    "dist_sma50": ("Price vs 50-day average", "%"),
    "dist_sma200": ("Price vs 200-day average", "%"),
    "chg_1d": ("1-day change", "%"),
    "chg_5d": ("5-day change", "%"),
    "chg_21d": ("1-month change (21 days)", "%"),
    "volume": ("Volume", "M shares"),
    "rel_volume": ("Volume vs prior 20-day average", "x"),
}


def sma(values, n):
    """Trailing simple average; None until n values exist."""
    out, total = [], 0.0
    for i, v in enumerate(values):
        total += v
        if i >= n:
            total -= values[i - n]
        out.append(total / n if i >= n - 1 else None)
    return out


def pct(new, old):
    return None if new is None or not old else (new / old - 1) * 100


def rnd(x, n=2):
    return None if x is None else round(x, n)


def scale(x, lo, hi):
    """Map lo..hi linearly onto 0..100, clamped at both ends."""
    return max(0.0, min(100.0, (x - lo) / (hi - lo) * 100))


def gauge_label(score):
    for limit, label in ((25, "Risk-off"), (45, "Cautious"), (55, "Neutral"), (75, "Constructive")):
        if score < limit:
            return label
    return "Risk-on"


class Market:
    """All derived numbers for one provider, computed once at start-up."""

    def __init__(self, provider):
        self.provider = provider
        everything = {i.symbol: i for i in provider.instruments()}
        bars = {s: provider.bars(s) for s in everything}
        self.as_of, withheld, warnings = check(bars)
        self.quality = {"checked": len(everything), "withheld": withheld, "warnings": warnings}
        self.withheld = {x["symbol"]: x["reason"] for x in withheld}
        self.instruments = {s: i for s, i in everything.items() if s not in self.withheld}
        for s in INDEXES:  # the gauge and overview are wrong without all four, so stop instead
            if s not in self.instruments:
                raise DataError(f"{s} is required: {self.withheld.get(s, 'not in the data source')}")
        self.stocks = [s for s, i in self.instruments.items() if i.kind == "stock"]
        if not self.stocks:
            raise DataError("no stock has usable data")
        self.data = {s: bars[s] for s in self.instruments}
        self.avg = {s: {n: sma([b.close for b in bars], n) for n in AVERAGES}
                    for s, bars in self.data.items()}
        self.quotes = {s: self._quote(s) for s in self.instruments}
        self.history = self._breadth_history()

    # ---- per ticker -------------------------------------------------------
    def _quote(self, s):
        """Unrounded numbers; rounding happens only on the way out."""
        bars, ins = self.data[s], self.instruments[s]
        close = [b.close for b in bars]
        last = close[-1]

        def change(n):
            return pct(last, close[-1 - n]) if len(close) > n else None

        prior = [b.volume for b in bars[-21:-1]]
        q = {"symbol": s, "name": ins.name, "sector": ins.sector, "kind": ins.kind,
             "date": bars[-1].date, "price": last, "change": last - close[-2],
             "chg_1d": change(1), "chg_5d": change(5), "chg_21d": change(21),
             "chg_63d": change(63), "chg_252d": change(YEAR),
             "volume": bars[-1].volume, "avg_volume": sum(prior) / len(prior),
             "rel_volume": bars[-1].volume / (sum(prior) / len(prior))}
        for n in AVERAGES:
            a = self.avg[s][n][-1]
            q[f"sma{n}"], q[f"dist_sma{n}"] = a, pct(last, a)
        return q

    @staticmethod
    def _round(q):
        whole = ("volume", "avg_volume")
        return {k: (round(v) if k in whole else rnd(v)) if isinstance(v, (int, float)) else v
                for k, v in q.items()}

    def quote(self, s):
        return self._round(self.quotes[s])

    def quotes_for(self, symbols):
        return {"quotes": [self.quote(s) for s in symbols if s in self.quotes],
                "unknown": [s for s in symbols if s not in self.quotes]}

    def stock(self, s):
        bars, q = self.data[s], self.quotes[s]
        year = bars[-YEAR:]
        hi, lo = max(year, key=lambda b: b.high), min(year, key=lambda b: b.low)
        rets = [math.log(b.close / a.close) for a, b in zip(bars[-22:-1], bars[-21:])]
        mean = sum(rets) / len(rets)
        vol = math.sqrt(sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)) * math.sqrt(YEAR) * 100
        levels = [(f"{n}-day average", q[f"sma{n}"], None) for n in AVERAGES]
        levels += [("52-week high", hi.high, hi.date), ("52-week low", lo.low, lo.date)]
        return {
            "quote": self.quote(s),
            "stats": {"open": bars[-1].open, "high": bars[-1].high, "low": bars[-1].low,
                      "prev_close": bars[-2].close, "volatility_21d": rnd(vol, 1)},
            # distance = how far the price sits above (+) or below (-) the level
            "levels": [{"name": n, "level": rnd(v), "distance_pct": rnd(pct(q["price"], v)), "date": d}
                       for n, v, d in levels],
            "bars": [[b.date, b.open, b.high, b.low, b.close, b.volume,
                      *(rnd(self.avg[s][n][i]) for n in AVERAGES)] for i, b in enumerate(bars)],
            "bar_columns": ["date", "open", "high", "low", "close", "volume", "sma20", "sma50", "sma200"]}

    # ---- breadth ----------------------------------------------------------
    def _breadth_history(self):
        """Stocks only (ETFs excluded), aligned by date so gaps cannot shift a series."""
        rows = {}
        for s in self.stocks:
            bars = self.data[s]
            for i in range(1, len(bars)):
                r = rows.setdefault(bars[i].date, {"adv": 0, "dec": 0, "n": 0, **{
                    k: 0 for n in AVERAGES for k in (f"above{n}", f"n{n}")}})
                r["n"] += 1
                r["adv"] += bars[i].close > bars[i - 1].close
                r["dec"] += bars[i].close < bars[i - 1].close
                for n in AVERAGES:
                    a = self.avg[s][n][i]
                    if a is not None:
                        r[f"n{n}"] += 1
                        r[f"above{n}"] += bars[i].close > a
        out = []
        for d in sorted(rows):
            r = rows[d]
            out.append({"date": d, "advancers": r["adv"], "decliners": r["dec"], "adv_pct": r["adv"] / r["n"] * 100,
                        **{f"pct{n}": r[f"above{n}"] / r[f"n{n}"] * 100 if r[f"n{n}"] else None for n in AVERAGES},
                        **{k: r[k] for n in AVERAGES for k in (f"above{n}", f"n{n}")}})
        return out

    def breadth(self):
        now = self.history[-1]
        highs = lows = 0
        for s in self.stocks:
            window = [b.close for b in self.data[s][-YEAR:]]
            highs += window[-1] == max(window)
            lows += window[-1] == min(window)
        sectors = {}
        for s in self.stocks:
            q = self.quotes[s]
            x = sectors.setdefault(q["sector"], {"sector": q["sector"], "stocks": 0, "above50": 0})
            x["stocks"] += 1
            x["above50"] += q["dist_sma50"] is not None and q["dist_sma50"] > 0
        for x in sectors.values():
            x["pct50"] = rnd(x["above50"] / x["stocks"] * 100, 1)
        return {
            "as_of": now["date"], "universe_size": len(self.stocks),
            "above": [{"average": n, "count": now[f"above{n}"], "of": now[f"n{n}"], "pct": rnd(now[f"pct{n}"], 1)}
                      for n in AVERAGES],
            "advancers": now["advancers"], "decliners": now["decliners"],
            "unchanged": len(self.stocks) - now["advancers"] - now["decliners"],
            "new_highs_52w": highs, "new_lows_52w": lows,
            "sectors": sorted(sectors.values(), key=lambda x: (-x["pct50"], x["sector"])),
            "history": [[h["date"], rnd(h["pct50"], 1), rnd(h["pct200"], 1)] for h in self.history[-YEAR:]]}

    # ---- risk gauge -------------------------------------------------------
    def risk_gauge(self):
        """Weighted mean of six 0-100 scores: 50% trend, 50% breadth. 100 = risk-on.

        A component without enough history gets no score, and the rest are reweighted.
        """
        spy, now = self.quotes["SPY"], self.history[-1]
        pairs = [(self.quotes[s]["sma50"], self.quotes[s]["sma200"]) for s in INDEXES]
        rising = None if any(None in p for p in pairs) else sum(a > b for a, b in pairs)
        adv10 = sum(h["adv_pct"] for h in self.history[-10:]) / len(self.history[-10:])
        # group, name, raw value, unit, value scoring 0, value scoring 100, weight
        parts = [
            ("Trend", "SPY vs 50-day average", spy["dist_sma50"], "%", -5, 5, 15),
            ("Trend", "SPY vs 200-day average", spy["dist_sma200"], "%", -10, 10, 20),
            ("Trend", "Index ETFs with 50-day above 200-day", rising, "of 4", 0, 4, 15),
            ("Breadth", "Stocks above 50-day average", now["pct50"], "%", 0, 100, 20),
            ("Breadth", "Stocks above 200-day average", now["pct200"], "%", 0, 100, 15),
            ("Breadth", "Advancing stocks, 10-day average", adv10, "%", 30, 70, 15)]
        available = sum(p[-1] for p in parts if p[2] is not None)  # never 0: advancers need 2 bars
        comps, total = [], 0.0
        for group, name, value, unit, lo, hi, weight in parts:
            score = None if value is None else scale(value, lo, hi)
            points = None if score is None else score * weight / available
            total += points or 0
            comps.append({"group": group, "name": name, "value": rnd(value), "unit": unit, "scale": [lo, hi],
                          "weight": weight, "score": rnd(score, 1), "points": rnd(points, 1)})
        return {"score": round(total), "score_exact": rnd(total, 2), "label": gauge_label(round(total)),
                "components": comps}

    def overview(self):
        b = self.breadth()
        return {"as_of": self.as_of, "gauge": self.risk_gauge(),
                "indexes": [{**self.quote(s), "spark": [x.close for x in self.data[s][-63:]]} for s in INDEXES],
                "breadth": {k: b[k] for k in ("above", "advancers", "decliners", "universe_size")}}

    # ---- screener ---------------------------------------------------------
    def screen(self, field, op, value):
        """One rule over the stocks. Volume thresholds are in millions of shares."""
        if field not in FIELDS:
            raise ValueError(f"unknown field: {field!r}")
        if op not in ("above", "below"):
            raise ValueError("op must be 'above' or 'below'")
        if not math.isfinite(value):
            raise ValueError("value must be a finite number")
        limit = value * 1e6 if field == "volume" else value
        hits = [q for q in (self.quotes[s] for s in self.stocks) if q[field] is not None
                and (q[field] > limit if op == "above" else q[field] < limit)]
        hits.sort(key=lambda q: q[field], reverse=op == "above")
        label, unit = FIELDS[field]
        return {"rule": {"field": field, "op": op, "value": value, "label": label, "unit": unit},
                "as_of": self.as_of, "universe_size": len(self.stocks), "count": len(hits),
                "results": [self._round(q) for q in hits]}

    # ---- macro ------------------------------------------------------------
    def macro(self):
        out = []
        for m in self.provider.macro():
            pts = [(d, v) for d, v in m.points]
            if m.transform == "yoy":  # match the same month a year earlier, by date
                by = dict(pts)
                pts = [(d, pct(v, by[prev])) for d, v in pts
                       if (prev := f"{int(d[:4]) - 1}{d[4:]}") in by]
            d, v = pts[-1]
            back = 1 if m.frequency == "monthly" else 21
            year_ago = f"{int(d[:4]) - 1}{d[4:]}"
            ref_d, ref_v = pts[max(0, len(pts) - 1 - back)]
            out.append({"id": m.id, "name": m.name, "unit": m.unit, "frequency": m.frequency, "date": d,
                        "value": rnd(v), "change": rnd(rnd(v) - rnd(ref_v)), "change_since": ref_d,
                        "spark": [rnd(x) for day, x in pts if day >= year_ago]})
        return {"series": out}
