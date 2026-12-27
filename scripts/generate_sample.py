#!/usr/bin/env python3
"""Regenerate data/sample/. Deterministic: same seed -> byte-identical files.

ALL VALUES ARE SYNTHETIC. Tickers and company names are real; prices, volumes and
macro readings come from a seeded factor model (market + sector + stock-specific)
and are only scaled to plausible magnitudes. Never use them for a decision.
"""
import csv, json, math, random
from datetime import date, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "sample"
SEED = 20261224
LAST = date(2026, 12, 24)
N_BARS = 504  # two trading years: a 200-day average plus a full year of history

HOLIDAYS = {date.fromisoformat(d) for d in (
    "2024-12-25 2025-01-01 2025-01-09 2025-01-20 2025-02-17 2025-04-18 2025-05-26 "
    "2025-06-19 2025-07-04 2025-09-01 2025-11-27 2025-12-25 2026-01-01 2026-01-19 "
    "2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 "
    "2026-12-25").split()}

# symbol, name, sector, final price, beta, daily idiosyncratic vol %, avg volume (M)
ETFS = [
    ("SPY", "SPDR S&P 500 ETF", 690, 72), ("QQQ", "Invesco QQQ Trust", 620, 48),
    ("IWM", "iShares Russell 2000 ETF", 248, 34), ("DIA", "SPDR Dow Jones Industrial Average ETF", 482, 4)]
STOCKS = [
    ("AAPL", "Apple", "Technology", 272, 1.1, 1.1, 48), ("MSFT", "Microsoft", "Technology", 486, 1.0, 1.0, 22),
    ("NVDA", "NVIDIA", "Technology", 188, 1.7, 1.9, 185), ("AVGO", "Broadcom", "Technology", 349, 1.5, 1.9, 24),
    ("AMD", "Advanced Micro Devices", "Technology", 214, 1.8, 2.3, 41), ("ORCL", "Oracle", "Technology", 197, 1.2, 1.8, 16),
    ("CRM", "Salesforce", "Technology", 264, 1.2, 1.6, 7), ("ADBE", "Adobe", "Technology", 353, 1.1, 1.6, 4),
    ("INTC", "Intel", "Technology", 37, 1.4, 2.4, 88), ("GOOGL", "Alphabet", "Communication", 313, 1.1, 1.4, 34),
    ("META", "Meta Platforms", "Communication", 662, 1.2, 1.6, 14), ("NFLX", "Netflix", "Communication", 94, 1.0, 1.7, 38),
    ("DIS", "Walt Disney", "Communication", 112, 1.0, 1.3, 9), ("AMZN", "Amazon", "Consumer Discretionary", 232, 1.2, 1.3, 39),
    ("TSLA", "Tesla", "Consumer Discretionary", 463, 1.9, 2.8, 82), ("HD", "Home Depot", "Consumer Discretionary", 346, 0.9, 1.1, 4),
    ("MCD", "McDonald's", "Consumer Discretionary", 310, 0.5, 0.9, 3.4), ("NKE", "Nike", "Consumer Discretionary", 61, 1.1, 1.7, 14),
    ("WMT", "Walmart", "Consumer Staples", 111, 0.6, 1.0, 18), ("COST", "Costco", "Consumer Staples", 871, 0.8, 1.0, 2.3),
    ("PG", "Procter & Gamble", "Consumer Staples", 144, 0.3, 0.8, 8), ("KO", "Coca-Cola", "Consumer Staples", 70, 0.3, 0.7, 16),
    ("JPM", "JPMorgan Chase", "Financials", 327, 1.0, 0.9, 9), ("BAC", "Bank of America", "Financials", 56, 1.1, 1.0, 36),
    ("GS", "Goldman Sachs", "Financials", 902, 1.3, 1.1, 2.1), ("V", "Visa", "Financials", 354, 0.8, 0.9, 6),
    ("UNH", "UnitedHealth", "Health Care", 332, 0.5, 2.0, 8), ("JNJ", "Johnson & Johnson", "Health Care", 207, 0.3, 0.9, 8),
    ("LLY", "Eli Lilly", "Health Care", 1077, 0.6, 1.9, 3.2), ("PFE", "Pfizer", "Health Care", 25, 0.5, 1.2, 46),
    ("MRK", "Merck", "Health Care", 106, 0.4, 1.3, 12), ("XOM", "Exxon Mobil", "Energy", 119, 0.6, 0.9, 15),
    ("CVX", "Chevron", "Energy", 150, 0.6, 0.9, 8), ("COP", "ConocoPhillips", "Energy", 92, 0.7, 1.2, 7),
    ("CAT", "Caterpillar", "Industrials", 583, 1.2, 1.2, 3.1), ("BA", "Boeing", "Industrials", 218, 1.2, 1.7, 7),
    ("GE", "GE Aerospace", "Industrials", 318, 1.2, 1.3, 5), ("UPS", "United Parcel Service", "Industrials", 101, 0.9, 1.3, 6),
    ("NEE", "NextEra Energy", "Utilities", 80, 0.5, 1.2, 10), ("LIN", "Linde", "Materials", 426, 0.8, 0.8, 2.2)]

# Market regimes: (number of bars, drift %/day, vol %/day)
REGIMES = [(45, .05, .7), (35, -.42, 1.7), (60, .27, 1.0), (110, .09, .65), (40, -.12, 1.0),
           (90, .10, .7), (30, -.20, 1.1), (60, .16, .75), (34, .03, .8)]


def sessions():
    out, d = [], LAST
    while len(out) < N_BARS:
        if d.weekday() < 5 and d not in HOLIDAYS:
            out.append(d)
        d -= timedelta(days=1)
    return out[::-1]


def bars_from_returns(rng, days, rets, last_price, avg_vol_m):
    """Turn daily % returns into OHLCV rows, scaled so the final close is last_price."""
    level, closes = 1.0, []
    for r in rets:
        level *= math.exp(r / 100)
        closes.append(level)
    k = last_price * (1 + rng.uniform(-.004, .004)) / closes[-1]  # avoid round-number closes
    closes = [c * k for c in closes]
    rows = []
    typical = sum(abs(r) for r in rets) / len(rets)
    for i, (d, c) in enumerate(zip(days, closes)):
        prev = closes[i - 1] if i else c / math.exp(rets[0] / 100)
        o = prev * math.exp(rng.gauss(0, typical * .35) / 100)
        hi = max(o, c) * (1 + abs(rng.gauss(0, typical * .45)) / 100)
        lo = min(o, c) * (1 - abs(rng.gauss(0, typical * .45)) / 100)
        vol = avg_vol_m * 1e6 * math.exp(rng.gauss(-.05, .2)) * (.75 + .25 * abs(rets[i]) / typical)
        if (d.month, d.day) == (12, 24):
            vol *= .45  # half-day session
        rows.append([d.isoformat(), *(f"{x:.2f}" for x in (o, hi, lo, c)), int(vol)])
    return rows


def main():
    rng = random.Random(SEED)
    days = sessions()
    market = []
    for n, mu, sd in REGIMES:  # centre the noise so each regime delivers its stated drift
        z = [rng.gauss(0, sd) for _ in range(n)]
        market += [mu + x - sum(z) / n for x in z]
    assert len(market) == N_BARS
    sector = {s: [rng.gauss(.0, .45) for _ in days] for s in sorted({x[2] for x in STOCKS})}
    OUT.mkdir(parents=True, exist_ok=True)

    series, universe = {}, []
    size = [rng.gauss(-.01, .55) for _ in days]
    etf_returns = {
        "SPY": market,
        "QQQ": [1.12 * m + .6 * t + rng.gauss(.01, .12) for m, t in zip(market, sector["Technology"])],
        "IWM": [1.12 * m + z for m, z in zip(market, size)],
        "DIA": [.85 * m + .3 * f + rng.gauss(0, .2) for m, f in zip(market, sector["Financials"])]}
    for sym, name, price, vol in ETFS:
        universe.append({"symbol": sym, "name": name, "sector": "Index ETF", "kind": "etf"})
        series[sym] = bars_from_returns(rng, days, etf_returns[sym], price, vol)
    for sym, name, sec, price, beta, idio, vol in STOCKS:
        # A slow-moving personal drift gives each stock its own trend, not just noise.
        drift, rets = 0.0, []
        for m, s in zip(market, sector[sec]):
            drift = .97 * drift + rng.gauss(0, idio * .022)
            rets.append(beta * m + s + drift + rng.gauss(0, idio))
        universe.append({"symbol": sym, "name": name, "sector": sec, "kind": "stock"})
        series[sym] = bars_from_returns(rng, days, rets, price, vol)

    (OUT / "universe.json").write_text(json.dumps(universe, indent=1) + "\n")
    with open(OUT / "bars.csv", "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow("symbol date open high low close volume".split())
        for sym, rows in series.items():
            w.writerows([sym, *r] for r in rows)

    # Macro: 25 monthly points for policy rate / CPI, daily for Treasury yields.
    months = [date(2024 + (10 + i) // 12, (10 + i) % 12 + 1, 1) for i in range(25)]  # Nov 2024..Nov 2026
    ff = [4.64, 4.48] + [4.33] * 8 + [4.22, 4.09, 3.88, 3.72] + [3.64] * 5 + [3.52, 3.39, 3.39, 3.39, 3.27, 3.14]
    cpi, lvl = [], 316.4
    for _ in months:
        cpi.append([lvl])
        lvl *= 1 + rng.gauss(.225, .06) / 100
    y2, y10, a, b = [], [], 4.25, 4.45
    for i in range(N_BARS):
        t = i / (N_BARS - 1)
        a += .06 * ((4.25 - .95 * t) - a) + rng.gauss(0, .035)
        b += .06 * ((4.45 - .40 * t) - b) + rng.gauss(0, .04)
        y2.append(a); y10.append(b)
    macro = [
        {"id": "FEDFUNDS", "name": "Fed funds", "unit": "%", "frequency": "monthly", "transform": "level",
         "points": [[m.isoformat(), v] for m, v in zip(months, ff)]},
        {"id": "DGS2", "name": "2Y Treasury", "unit": "%", "frequency": "daily", "transform": "level",
         "points": [[d.isoformat(), round(v, 2)] for d, v in zip(days, y2)]},
        {"id": "DGS10", "name": "10Y Treasury", "unit": "%", "frequency": "daily", "transform": "level",
         "points": [[d.isoformat(), round(v, 2)] for d, v in zip(days, y10)]},
        {"id": "CPIAUCSL", "name": "CPI, YoY", "unit": "%", "frequency": "monthly", "transform": "yoy",
         "points": [[m.isoformat(), round(v[0], 3)] for m, v in zip(months, cpi)]}]
    (OUT / "macro.json").write_text(json.dumps(macro) + "\n")
    print(f"{len(universe)} tickers x {N_BARS} bars, {days[0]} .. {days[-1]}, {len(macro)} macro series -> {OUT}")


if __name__ == "__main__":
    main()
