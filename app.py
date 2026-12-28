#!/usr/bin/env python3
"""Wall Street Terminal: `python3 app.py`, then open the printed URL. Standard library only."""
import argparse
import gzip
import json
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from terminal.analytics import FIELDS, Market
from terminal.providers import PROVIDERS
from terminal.quality import DataError

STATIC = Path(__file__).resolve().parent / "static"
# Fixed list of served files, so a request path never reaches the file system.
FILES = {"/": ("index.html", "text/html"), "/index.html": ("index.html", "text/html"),
         "/app.js": ("app.js", "text/javascript"), "/style.css": ("style.css", "text/css")}
MAX_SYMBOLS = 100


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def api(market, path, query):
    """Route an /api/ request to a JSON-ready value. No HTTP objects, so tests call it directly."""
    def arg(name, default=None):
        value = query.get(name, [default])[0]
        if value is None:
            raise ApiError(400, f"missing parameter: {name}")
        return value

    if path == "/api/meta":
        p = market.provider
        return {"provider": p.name, "synthetic": p.synthetic, "description": p.description, "as_of": market.as_of,
                "quality": market.quality,
                "instruments": [{"symbol": i.symbol, "name": i.name, "kind": i.kind}
                                for i in market.instruments.values()],
                "fields": [{"id": k, "label": label, "unit": unit} for k, (label, unit) in FIELDS.items()]}
    if path == "/api/overview":
        return market.overview()
    if path == "/api/breadth":
        return market.breadth()
    if path == "/api/macro":
        return market.macro()
    if path == "/api/screener":
        try:
            return market.screen(arg("field"), arg("op"), float(arg("value")))
        except ValueError as e:
            raise ApiError(400, str(e)) from None
    if path == "/api/quotes":
        symbols = [s.strip().upper() for s in arg("symbols").split(",") if s.strip()]
        if len(symbols) > MAX_SYMBOLS:
            raise ApiError(400, f"at most {MAX_SYMBOLS} symbols")
        return market.quotes_for(list(dict.fromkeys(symbols)))
    if path.startswith("/api/stock/"):
        symbol = unquote(path.removeprefix("/api/stock/")).upper()
        if symbol in market.withheld:
            raise ApiError(409, f"{symbol} is withheld by the data check: {market.withheld[symbol]}")
        if symbol not in market.instruments:
            raise ApiError(404, f"unknown ticker: {symbol[:20]}")
        return market.stock(symbol)
    raise ApiError(404, "no such endpoint")


def make_handler(market):
    class Handler(BaseHTTPRequestHandler):
        server_version = "WallStreetTerminal/1"

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path.startswith("/api/"):
                try:
                    status, body = 200, api(market, url.path, parse_qs(url.query))
                except ApiError as e:
                    status, body = e.status, {"error": str(e)}
                except Exception as e:  # keep the UI's error message readable
                    self.log_error("%s: %r", self.path, e)
                    status, body = 500, {"error": "internal error, see the server log"}
                self.reply(status, "application/json", json.dumps(body, allow_nan=False).encode())
            elif url.path in FILES:
                name, kind = FILES[url.path]
                self.reply(200, kind, (STATIC / name).read_bytes())
            else:
                self.reply(404, "text/plain", b"not found\n")

        do_HEAD = do_GET

        def reply(self, status, kind, body):
            self.send_response(status)
            self.send_header("Content-Type", f"{kind}; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
            if len(body) > 1000 and "gzip" in self.headers.get("Accept-Encoding", ""):
                body = gzip.compress(body, 5)
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def log_message(self, fmt, *args):
            pass  # quiet on success; log_error below still reports unexpected failures

        def log_error(self, fmt, *args):
            super().log_message(fmt, *args)

    return Handler


def lan_address():
    """This machine's address on the local network. UDP connect() sends no packet."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))
            return s.getsockname()[0]
    except OSError:
        return None


def main():
    p = argparse.ArgumentParser(description="Private market terminal")
    p.add_argument("--host", default="0.0.0.0", help="0.0.0.0 allows phones on your network; 127.0.0.1 is this machine only")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--provider", choices=PROVIDERS, default="sample")
    a = p.parse_args()
    try:
        market = Market(PROVIDERS[a.provider]())
    except DataError as e:
        sys.exit(f"Not starting, the data failed its check: {e}")
    try:
        server = ThreadingHTTPServer((a.host, a.port), make_handler(market))
    except OSError as e:
        sys.exit(f"Cannot listen on {a.host}:{a.port} ({e.strerror}). Try: python3 app.py --port {a.port + 1}")
    print(f"Wall Street Terminal | {market.provider.description} | {len(market.instruments)} tickers, as of {market.as_of}")
    for kind in ("withheld", "warnings"):
        for x in market.quality[kind]:
            print(f"  data check, {'withheld' if kind == 'withheld' else 'warning'}: {x['symbol']} {x['reason']}")
    print(f"  this machine:  http://localhost:{a.port}")
    lan = lan_address() if a.host == "0.0.0.0" else None
    if lan:
        print(f"  phone (same Wi-Fi):  http://{lan}:{a.port}")
    print("Ctrl+C to stop", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
