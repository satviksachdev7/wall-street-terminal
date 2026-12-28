# Wall Street Terminal

A private market dashboard: overview with a risk gauge, breadth, a one-rule screener, stock pages, a watchlist and a macro strip. It runs offline and is laid out for phones.

**The bundled data is synthetic.** Tickers and company names are real. Every price, volume and macro reading comes from a seeded random model, and the app says so on every page. Don't make decisions from it.

## Run

```bash
python3 app.py
```

Needs Python 3.10 or newer and nothing else: no packages, no API keys, no network. The command prints two addresses, one for this machine (`http://localhost:8000`) and one for a phone on the same Wi-Fi.

There is no login, so anyone on your network can open the app while it runs. To keep it to this machine, add `--host 127.0.0.1`. To change the port, add `--port 8080`.

## Test

```bash
python3 -m unittest discover tests
```

`node scripts/capture_examples.js` drives the running app in a phone-sized browser, checks each flow and rewrites `examples/`. It needs Playwright. The app does not.

There is a [63-second video walkthrough](examples/walkthrough.mp4). `FLOWS.md` has the steps to record it again.

## Static version, no server

`static-export/` is the same app with the calculations done in the browser. Upload that folder to any static host, or open `static-export/index.html` on a computer. After changing `static/`, `data/sample/` or `terminal/analytics.py`, refresh it as described in [static-export/README.md](static-export/README.md).

### GitHub Pages

Site address: https://satviksachdev7.github.io/wall-street-terminal/

`.github/workflows/pages.yml` publishes `static-export/` on every push to `main`. It needs one setting, made once: in the repository's **Settings > Pages**, set **Source** to **GitHub Actions**. If a deployment ran before that, run it again from the **Actions** tab. The workflow publishes the committed files and does not rebuild them, so refresh the export before you push.

## Architecture

```
data/sample/  ->  DataProvider  ->  Market (analytics)  ->  JSON API  ->  browser UI
                  providers.py      analytics.py            app.py        static/
```

| File | Job |
|---|---|
| `terminal/providers.py` | `DataProvider` interface and `SampleProvider` |
| `terminal/quality.py` | Data check that runs before any calculation |
| `terminal/analytics.py` | All calculations. No file or network access |
| `app.py` | Command line, JSON API, static files (Python standard library) |
| `static/` | Single-page UI in plain JavaScript, with SVG charts and no build step |
| `scripts/generate_sample.py` | Rebuilds `data/sample/`; the same seed gives the same files |
| `examples/`, `FLOWS.md` | Captured output and a walkthrough of each flow |

Data is loaded and averages are computed once at start-up.

### Add a data source

Subclass `DataProvider`, implement three methods, and add the class to `PROVIDERS`. It is then available as `python3 app.py --provider <name>`.

| Method | Returns |
|---|---|
| `instruments()` | Every ticker, with `kind` set to `"etf"` or `"stock"`. Must include SPY, QQQ, IWM and DIA |
| `bars(symbol)` | Daily bars, oldest first |
| `macro()` | FRED-style series, oldest first |

Leave `synthetic = False` for real data and set `description`, which the UI shows under the macro strip. Only the sample provider exists today.

`bars()` must return prices and volumes adjusted for splits.

### Data check

Every ticker is checked at start-up. The result shows under the macro strip and in `/api/meta`.

| Finding | What happens |
|---|---|
| One-day jump that matches a split ratio within 8% | Withheld |
| Last price not from the date most tickers share | Withheld |
| Fewer than 3 bars, missing, zero or impossible values, dates out of order | Withheld |
| Any other one-day move of 30% or more | Kept, with a warning |
| Missing trading days | Kept, with a warning |

A withheld ticker is left out of every page, screen and breadth count. If SPY, QQQ, IWM or DIA is withheld, the app does not start. A real crash that lands near a split ratio, such as −50%, is withheld too. The check does not notice when the whole feed is old, or a dividend that is not adjusted for.

### API

| Endpoint | Returns |
|---|---|
| `/api/meta` | Data source, data check result, tickers, screener measures |
| `/api/overview` | Index ETFs, risk gauge, breadth summary |
| `/api/breadth` | Current breadth, sectors, one-year history |
| `/api/screener?field=dist_sma50&op=above&value=0` | Matching stocks |
| `/api/stock/NVDA` | Quote, stats, levels, bars |
| `/api/quotes?symbols=NVDA,JPM` | Quotes for the watchlist |
| `/api/macro` | Macro series |

## How the risk gauge works

Each reading is placed on a fixed scale from 0 to 100 and capped at both ends. The gauge is the weighted average. 100 means risk-on.

| Component | Scores 0 at | Scores 100 at | Weight |
|---|---|---|---|
| SPY vs 50-day average | −5% | +5% | 15% |
| SPY vs 200-day average | −10% | +10% | 20% |
| Index ETFs with 50-day above 200-day | 0 of 4 | 4 of 4 | 15% |
| Stocks above 50-day average | 0% | 100% | 20% |
| Stocks above 200-day average | 0% | 100% | 15% |
| Advancing stocks, 10-day average | 30% | 70% | 15% |

Labels: below 25 Risk-off, 25–44 Cautious, 45–54 Neutral, 55–74 Constructive, 75 and up Risk-on. The weights and scales are judgment calls and have not been backtested. They live in `risk_gauge()`.

## Limits of v1

- Breadth covers the 40 bundled large-cap stocks, not the full membership of any index.
- The 52-week high and low use intraday prices on the stock page and closing prices on the breadth page.
- The watchlist lives in one browser and does not sync between devices.
- Prices are end of day.
