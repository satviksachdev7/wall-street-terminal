# Static export

The Wall Street Terminal without a Python server. The same pages and sample data, with every calculation done in the browser.

**The data is synthetic.** The app says so on every page, as the Python version does.

## Use it

- **Host it:** upload this folder to any static host. It needs no build step or server settings, and it works in a sub-folder.
- **Open it on a computer:** open `index.html`. Keep the files together.
- **On a phone:** use a hosted address. Phone file viewers often don't run a page's scripts.

A public host makes the app visible to anyone with the address. The watchlist stays in the browser's `localStorage`, so each device and each address has its own list.

## Files

| File | Source |
|---|---|
| `index.html`, `style.css` | Generated from `static/` |
| `app.js` | Generated from `static/app.js`. Only `get()` differs: it calls `analytics.js`, not the server |
| `data.js` | Generated from `data/sample/`: `bars.csv`, `macro.json` and `universe.json` as JSON inside a script, plus the result of the data check, which runs at build time |
| `analytics.js` | **Written by hand.** A port of `terminal/analytics.py` and the API routes in `app.py` |

The data is a script because browsers block pages opened from disk from loading `.json` files.

## Refresh it

Run these from the repo folder after changing `static/` or `data/sample/`:

```bash
python3 scripts/build_static_export.py
```

```bash
node scripts/verify_static_export.js
```

If you change a formula in `terminal/analytics.py`, make the same change in `analytics.js` first. The build cannot do that for you, but the verify step fails until the two agree.

## Checks

| Command | What it proves | Needs |
|---|---|---|
| `python3 -m unittest discover tests` | The Python app works and the generated files here are up to date | Python |
| `node scripts/verify_static_export.js` | Every API response matches `app.py` exactly: all 44 stock pages, 96 screens, overview, breadth, macro, watchlist quotes and error messages | Python, Node 18+ |
| `node scripts/verify_static_pages.js` | Pages render the same HTML as `app.py` at phone size, both from disk and from a static host, and the watchlist persists | Also Playwright (setup is in `FLOWS.md`) |

Last result of the exact comparison: 159 responses, 246,060 values, all identical.
