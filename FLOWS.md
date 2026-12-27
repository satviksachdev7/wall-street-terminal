# Flows

Every value below was captured from a real run of the app on the bundled **synthetic** data (as of Dec 24, 2026). The data is fixed, so you should see the same numbers.

`examples/` holds the API response (`.json`), a phone screenshot (`.png`) and a standalone copy of the rendered page (`.html`) for each flow. The macro strip has no `.html` of its own because it appears on every page.

```
$ python3 app.py
Wall Street Terminal | Synthetic sample data, not real market prices | 44 tickers, as of 2026-12-24
  this machine:  http://localhost:8000
  phone (same Wi-Fi):  http://192.0.2.2:8000
Ctrl+C to stop
```

## 1. Market overview

1. Open `http://localhost:8000`. The page requests `/api/overview`.
2. Four tiles show the index ETFs with price, one-day change and a three-month line. Tap one for its stock page.
3. The risk gauge shows the score, its label and all six components.
4. A breadth summary links to the breadth page.

| ETF | Price | Change | 1-day |
|---|---|---|---|
| SPY | 690.65 | +0.74 | +0.11% |
| QQQ | 617.66 | +0.08 | +0.01% |
| IWM | 247.03 | −0.40 | −0.16% |
| DIA | 481.58 | +1.97 | +0.41% |

**Risk gauge: 63, Constructive** (62.94 before rounding)

| Component | Reading | Score | Weight | Points |
|---|---|---|---|---|
| SPY vs 50-day average | +1.31% | 63.1 | 15% | 9.5 |
| SPY vs 200-day average | +5.01% | 75.1 | 20% | 15.0 |
| Index ETFs with 50-day above 200-day | 4 of 4 | 100.0 | 15% | 15.0 |
| Stocks above 50-day average | 47.5% | 47.5 | 20% | 9.5 |
| Stocks above 200-day average | 52.5% | 52.5 | 15% | 7.9 |
| Advancing stocks, 10-day average | 46.25% | 40.6 | 15% | 6.1 |

Saved: [json](examples/overview.json), [png](examples/overview.png), [html](examples/overview.html)

## 2. Breadth

1. Tap **Breadth**. The page requests `/api/breadth`.
2. The server compares each of the 40 stocks with its own averages. ETFs are left out.
3. The page shows the current share above each average, a one-year chart, a sector breakdown and 52-week closing extremes.
4. Tap or hover on the chart to read a date, or open **Table of values**.

| Measure | Value |
|---|---|
| Above 20-day average | 13 of 40 (32.5%) |
| Above 50-day average | 19 of 40 (47.5%) |
| Above 200-day average | 21 of 40 (52.5%) |
| Up / down on the day | 18 / 22 |
| New 52-week closing highs / lows | 1 / 2 |
| Technology above 50-day | 6 of 9 |
| Industrials above 50-day | 0 of 4 |

Saved: [json](examples/breadth.json), [png](examples/breadth.png), [html](examples/breadth.html)

## 3. Screener

1. Tap **Screener**. It opens on "Price vs 50-day average above 0%".
2. Choose one measure, above or below, and a value. Measures are price vs the 20, 50 or 200-day average, 1-day, 5-day or 1-month change, volume, and volume vs its prior 20-day average.
3. Tap **Run screen**. The rule goes into the address, so a screen can be bookmarked.
4. Results are sorted with the strongest match first. Tap a ticker for its stock page.

Example: `/api/screener?field=chg_21d&op=above&value=5` gives **5 of 40 stocks**.

| Stock | 1-month change | Price | 1-day |
|---|---|---|---|
| INTC | +27.16% | 36.89 | +2.19% |
| META | +19.97% | 664.59 | +1.58% |
| LIN | +6.40% | 425.81 | +1.84% |
| GS | +5.38% | 899.22 | −0.11% |
| CVX | +5.36% | 149.90 | −0.51% |

A bad rule gets a 400 response: `{"error": "unknown field: 'price'"}`

Saved: [json](examples/screener.json), [png](examples/screener.png), [html](examples/screener.html)

## 4. Stock page

1. Type a ticker in **Go to ticker**, or tap one anywhere in the app. The page requests `/api/stock/NVDA`.
2. The chart shows the daily close with 50-day and 200-day averages, and volume below. Switch between 3M, 6M, 1Y and 2Y.
3. Tap, hover or use the arrow keys to read a day. A tap in the middle of the chart read: `Jul 15, 2026 | 114.75 Close | 114.69 50-day average | 136.46 200-day average | 293.7M Volume`
4. Below are the distance to each level and the key stats.

NVDA closed at **187.68**, −2.28 (−1.20%).

| Level | Price | Stock is |
|---|---|---|
| 20-day average | 179.95 | 4.30% above |
| 50-day average | 175.43 | 6.98% above |
| 200-day average | 137.55 | 36.44% above |
| 52-week high (Dec 24, 2026) | 194.38 | 3.45% below |
| 52-week low (Jun 24, 2026) | 101.29 | 85.29% above |

An unknown ticker gets a 404 response: `{"error": "unknown ticker: ZZZ"}`

Saved: [json](examples/stock-NVDA.json), [png](examples/stock-NVDA.png), [html](examples/stock-NVDA.html)

## 5. Watchlist

1. Tap **Add to watchlist** on a stock page, or type a ticker on the **Watchlist** page.
2. The list is saved in the browser under the `localStorage` key `wst.watchlist.v1`. The page then requests `/api/quotes` for those tickers.
3. Tap **×** to remove a ticker.

The captured run added NVDA from its stock page, added JPM, SPY and KO by typing, tried ZZZ, removed KO, then reloaded the page. After the reload:

```
localStorage["wst.watchlist.v1"] = ["NVDA","JPM","SPY"]
ZZZ -> "ZZZ is not one of the 44 bundled tickers."
```

| Stock | Price | 1-day | vs 50-day |
|---|---|---|---|
| NVDA | 187.68 | −1.20% | +6.98% |
| JPM | 325.85 | +1.89% | −3.36% |
| SPY | 690.65 | +0.11% | +1.31% |

Saved: [json](examples/watchlist.json), [png](examples/watchlist.png), [html](examples/watchlist.html)

## 6. Macro strip

1. The strip loads once from `/api/macro` and stays at the top of every page.
2. Each series shows its latest value, its change over one month in percentage points, and its date.
3. CPI is stored as an index level. The app converts it to a year-over-year change.

| Series | FRED id | Value | 1-month change | Date |
|---|---|---|---|---|
| Fed funds | FEDFUNDS | 3.14% | −0.13 | Nov 2026 |
| 2Y Treasury | DGS2 | 3.49% | +0.13 | Dec 24, 2026 |
| 10Y Treasury | DGS10 | 4.16% | +0.03 | Dec 24, 2026 |
| CPI, year over year | CPIAUCSL | 2.55% | +0.03 | Nov 2026 |

These are synthetic values under real FRED ids, not FRED readings.

Saved: [json](examples/macro.json), [png](examples/macro.png)

## Video walkthrough

[![Overview page, first frame of the walkthrough](examples/walkthrough-poster.png)](examples/walkthrough.mp4)

[examples/walkthrough.mp4](examples/walkthrough.mp4) is a continuous 63-second recording of the running app in a phone-sized window (390×844, saved at 780×1688). H.264, 30 frames per second, 3.8 MB, no sound.

| Time | Screen | What happens |
|---|---|---|
| 0:00 | Overview | Index tiles, then a pause on the risk gauge (63, Constructive) and its components |
| 0:11 | Breadth | Current shares, then the one-year chart and sectors |
| 0:21 | Screener | Runs "1-month change above 5%": 5 of 40 stocks match |
| 0:32 | Stock page | Goes to NVDA, taps the chart to read a day, switches to 3M, shows distance to levels |
| 0:48 | Watchlist | Starts empty, adds NVDA and JPM |
| 0:59 | Reload | Reloads the page; both tickers are still there |

The caption bar at the bottom and the yellow tap dot are added by the recording script. They are not part of the app. The screener's dropdown changes without showing its list, because a headless browser does not draw native dropdowns.

### Record it again

You need Python 3.10+, Node 18+ and `ffmpeg` with H.264 support. Install Playwright once, from the repo folder:

```bash
npm install --no-save playwright@1.63.0
```

```bash
npx playwright install chromium
```

Then record. The script starts and stops `app.py` itself, on port 8765:

```bash
node scripts/record_walkthrough.js
```

It takes about 80 seconds and rewrites the video and `examples/walkthrough-poster.png`. It stops with an error if a step fails, the page logs a script error, or the watchlist does not survive the reload.

The script drives the app with Playwright but saves frames from Chromium's own screencast and encodes them with `ffmpeg`. Playwright's built-in recorder only saves WebM.
