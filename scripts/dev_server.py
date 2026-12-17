"""Run the web app and API locally, no AWS needed.

    python scripts/dev_server.py            # real Open-Meteo forecasts
    python scripts/dev_server.py --fake     # synthetic weather (offline UI work)

Open http://localhost:8000. /subscribe is disabled locally (needs SNS).
"""
from __future__ import annotations

import argparse
import http.server
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "src"))
WEB = os.path.join(ROOT, "web")

import handlers  # noqa: E402


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def _api(self, method):
        n = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(n).decode() if n else None
        if self.path == "/subscribe":
            out = {"statusCode": 400, "body": json.dumps({"error": "Alerts need the AWS deployment (SNS)."})}
        else:
            out = handlers.api_handler({"requestContext": {"http": {"method": method}}, "rawPath": self.path, "body": body})
        self.send_response(out["statusCode"])
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(out["body"].encode())

    def do_GET(self):
        if self.path == "/config.js":
            self.send_response(200)
            self.send_header("content-type", "application/javascript")
            self.end_headers()
            self.wfile.write(f'window.KOHRA_API = "http://localhost:{self.server.server_port}";'.encode())
        elif self.path in ("/routes", "/model"):
            self._api("GET")
        else:
            super().do_GET()

    def do_POST(self):
        self._api("POST")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--fake", action="store_true", help="synthetic weather instead of Open-Meteo")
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
    print(f"Kohra Alert dev server on http://localhost:{args.port}")
    http.server.ThreadingHTTPServer(("", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
