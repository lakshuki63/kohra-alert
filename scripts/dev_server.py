"""Run the web app and API locally, no AWS needed.

    python scripts/dev_server.py            # real Open-Meteo forecasts
    python scripts/dev_server.py --track    # also fill the 30-day track record
    python scripts/dev_server.py --fake     # synthetic weather (offline UI work)
    python scripts/dev_server.py --port 8001  # run several worktrees side by side

Open http://localhost:8000. /subscribe is disabled locally (needs SNS).
"""
from __future__ import annotations

import argparse
import http.server
import json
import os
import sys
import urllib.parse

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "src"))
WEB = os.path.join(ROOT, "web")
# Local mode prints Hindi emails to the console; a Windows console (cp1252) can't encode them.
for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(encoding="utf-8", errors="replace")

import handlers  # noqa: E402
from kohra import routes  # noqa: E402

API_GETS = ("/routes", "/model", "/track-record", "/places", "/features")


class MemoryTable:
    """Stands in for DynamoDB so the track record works locally."""

    def __init__(self):
        self.items = {}

    def put_item(self, Item, **_):
        self.items[(Item["pk"], Item["sk"])] = Item

    def get_item(self, Key, **_):
        item = self.items.get((Key["pk"], Key["sk"]))
        return {"Item": item} if item else {}

    def query(self, ExpressionAttributeValues, **_):
        v = ExpressionAttributeValues
        return {"Items": [i for (pk, sk), i in sorted(self.items.items()) if pk == v[":p"] and v.get(":a", "") <= sk <= v.get(":b", "~")]}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def _api(self, method):
        n = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(n).decode() if n else None
        if self.path == "/subscribe":
            out = {"statusCode": 400, "body": json.dumps({"error": "Alerts need the AWS deployment (SNS)."})}
        else:
            path, _, query = self.path.partition("?")
            out = handlers.api_handler({
                "requestContext": {"http": {"method": method}}, "rawPath": path, "body": body,
                "queryStringParameters": dict(urllib.parse.parse_qsl(query)),
            })
        self.send_response(out["statusCode"])
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(out["body"].encode())

    def do_GET(self):
        if self.path.partition("?")[0] == "/config.js":
            self.send_response(200)
            self.send_header("content-type", "application/javascript")
            self.end_headers()
            self.wfile.write(f'window.KOHRA_API = "http://localhost:{self.server.server_port}";'.encode())
        elif self.path.partition("?")[0] in API_GETS or routes.known_path(self.path.partition("?")[0]):
            self._api("GET")
        else:
            super().do_GET()

    def do_POST(self):
        self._api("POST")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--fake", action="store_true", help="synthetic weather instead of Open-Meteo")
    ap.add_argument("--track", action="store_true", help="fill the track record from the past 30 days (takes a minute)")
    ap.add_argument("--model", help="path to kohra_model.json (default src/model)")
    args = ap.parse_args()
    from kohra import openmeteo, service
    from kohra.model import KohraModel

    if args.model:
        service._model = KohraModel.load(args.model)
    if args.fake:
        sys.path.insert(0, os.path.join(ROOT, "tests"))
        import synthetic

        start = service.now_ist().replace(minute=0, second=0, microsecond=0)
        from datetime import timedelta

        first = (start - timedelta(days=1)).strftime("%Y-%m-%dT00:00")
        openmeteo.forecast = lambda pts: [synthetic.hourly_block(first, 72, seed=i // 3) for i in range(len(pts))]
    table = MemoryTable()
    handlers._table = lambda: table
    if args.track:
        from kohra import verify

        print("track record:", verify.backfill(table, service.now_ist()), flush=True)
    print(f"Kohra Alert dev server on http://localhost:{args.port}")
    http.server.ThreadingHTTPServer(("", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
