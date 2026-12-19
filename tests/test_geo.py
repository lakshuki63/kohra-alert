import json
from datetime import datetime

import pytest
import synthetic
from kohra import geo, openmeteo, service
from kohra.model import KohraModel

import handlers


def fake_response(n=101, lat0=28.5, lon0=77.4, dlat=-0.01, seconds_per_span=(600, 1800)):
    """A straight north→south road, ~1.11 km per vertex, two spans with different speeds.

    Span 1 covers vertices 0..50 (~55.6 km) in 600 s (fast, limit 100).
    Span 2 covers vertices 50..100 (~55.6 km) in 1800 s (slow, limit 40).
    """
    line = [[lon0, lat0 + dlat * i] for i in range(n)]
    half = (n - 1) // 2
    spans = [
        {"GeometryOffset": 0, "Distance": 55600, "Duration": 999, "TypicalDuration": seconds_per_span[0], "SpeedLimit": {"MaxSpeed": 100.0}},
        {"GeometryOffset": half, "Distance": 55600, "TypicalDuration": seconds_per_span[1], "SpeedLimit": {"MaxSpeed": 40.0}},
    ]
    return {"Routes": [{"Legs": [{"Geometry": {"LineString": line}, "VehicleLegDetails": {"Spans": spans}}]}]}


def test_build_path_spreads_span_time_by_distance():
    path = geo.build_path(fake_response())
    assert len(path) == 101
    lat, lon, km, secs, limit = path[0]
    assert (lat, lon, km, secs, limit) == (28.5, 77.4, 0.0, 0.0, 100)
    assert path[50][3] == pytest.approx(600, abs=1)  # end of fast span
    assert path[25][3] == pytest.approx(300, abs=1)  # halfway through it
    assert path[-1][3] == pytest.approx(2400, abs=1)
    assert path[-1][2] == pytest.approx(111.2, abs=0.5)
    assert path[49][4] == 100 and path[50][4] == 40 and path[-1][4] == 40


def test_sample_path_uses_real_etas():
    path = geo.build_path(fake_response())
    pts = geo.sample_path(path, step_km=10)
    assert pts[0]["km"] == 0 and pts[-1]["km"] == pytest.approx(path[-1][2], abs=0.1)
    assert all(b["km"] > a["km"] for a, b in zip(pts, pts[1:]))
    # 11 equal steps over ~111 km: about 10 km apart
    assert len(pts) == 12
    # the slow second half takes 3x longer: ETA is not km / fixed speed
    mid = min(pts, key=lambda p: abs(p["km"] - path[50][2]))
    assert mid["eta_h"] == pytest.approx(600 / 3600, abs=0.03)
    assert pts[-1]["eta_h"] == pytest.approx(2400 / 3600, abs=0.01)
    assert pts[1]["limit_kmh"] == 100 and pts[-2]["limit_kmh"] == 40


def test_step_caps_points_on_long_routes():
    assert geo.step_for(190) == 10
    assert geo.step_for(800) == 20


def test_thin_keeps_ends_and_bounds_size():
    path = geo.build_path(fake_response(n=3001, dlat=-0.0003))
    thin = geo.thin(path, 500)
    assert len(thin) <= 501 and thin[0] == path[0] and thin[-1] == path[-1]


def test_no_route_and_too_long():
    with pytest.raises(geo.NoRoute):
        geo.build_path({"Routes": []})
    with pytest.raises(ValueError, match="too long"):
        geo.build_path(fake_response(n=1001, dlat=-0.01))  # ~1110 km


class DictCache:
    def __init__(self):
        self.d, self.puts = {}, 0

    def get(self, k):
        return self.d.get(k)

    def put(self, k, v):
        self.puts += 1
        self.d[k] = json.loads(json.dumps(v))


def test_route_is_cached():
    calls = []
    cache = DictCache()

    def calc(o, d, v, alternatives=0):
        calls.append(v)
        return fake_response()

    a = geo.route([28.5, 77.4], [27.5, 77.4], "bike", cache=cache, calculator=calc)
    b = geo.route([28.5, 77.4], [27.5, 77.4], "bike", cache=cache, calculator=calc)
    assert calls == ["bike"] and a == b and a["duration_min"] == 40 and a["vehicle"] == "bike"
    with pytest.raises(ValueError):
        geo.route([28.5, 77.4], [27.5, 77.4], "plane", calculator=calc)


# ---------- API ----------
def call(method, path, body=None, query=None):
    ev = {"requestContext": {"http": {"method": method}}, "rawPath": path, "body": json.dumps(body) if body else None,
          "queryStringParameters": query}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


@pytest.fixture
def offline(trained_model, monkeypatch):
    monkeypatch.setattr(service, "_model", KohraModel.load(str(trained_model)))
    monkeypatch.setattr(
        openmeteo, "forecast", lambda pts: [synthetic.hourly_block("2025-01-10T00:00", 72, seed=i) for i in range(len(pts))]
    )
    monkeypatch.setattr(service, "now_ist", lambda: datetime(2025, 1, 11, 1, 0))
    monkeypatch.setattr(geo, "calculate", lambda o, d, v, alternatives=0: fake_response())


def test_forecast_trip(offline):
    code, body = call("POST", "/forecast", {"origin": [28.5, 77.4], "destination": {"lat": 27.5, "lon": 77.4}, "vehicle": "truck"})
    assert code == 200, body
    assert body["routed"] and body["vehicle"] == "truck" and body["duration_min"] == 40
    assert len(body["path"]) == 101 and body["points"][-1]["eta_h"] == pytest.approx(0.667, abs=0.01)
    assert len(body["points"]) == len(body["dense"])


def test_forecast_trip_errors(offline, monkeypatch):
    assert call("POST", "/forecast", {"origin": [51.5, -0.1], "destination": [27.5, 77.4]})[0] == 400
    assert call("POST", "/forecast", {"origin": [28.5, 77.4], "destination": [27.5, 77.4], "vehicle": "boat"})[0] == 400
    assert call("POST", "/forecast", {"origin": [28.5, 77.4]})[0] == 400

    def no_road(o, d, v, alternatives=0):
        raise geo.NoRoute("no road route found between these places")

    monkeypatch.setattr(geo, "calculate", no_road)
    code, body = call("POST", "/forecast", {"origin": [28.5, 77.4], "destination": [27.5, 77.4]})
    assert code == 400 and body["code"] == "no_route"

    def down(o, d, v, alternatives=0):
        raise geo.MapsError("boom")

    monkeypatch.setattr(geo, "calculate", down)
    code, body = call("POST", "/forecast", {"origin": [28.5, 77.4], "destination": [27.5, 77.4]})
    assert code == 502 and body["code"] == "maps" and "boom" not in body["error"]


def test_places(monkeypatch):
    seen = {}

    def fake_suggest(q, near=None, limit=6):
        seen["near"] = near
        return [{"label": "Agra Fort", "place_id": "x", "lat": 27.17, "lon": 78.02}]

    monkeypatch.setattr(geo, "suggest", fake_suggest)
    monkeypatch.setattr(geo, "get_place", lambda pid: {"label": "Sector 62", "place_id": pid, "lat": 28.62, "lon": 77.36})
    code, body = call("GET", "/places", query={"q": "agra", "near": "28.5,77.4"})
    assert code == 200 and body["results"][0]["label"] == "Agra Fort" and seen["near"] == [28.5, 77.4]
    call("GET", "/places", query={"q": "agra", "near": "51,0"})
    assert seen["near"] is None  # outside India: ignored, not an error
    assert call("GET", "/places", query={"id": "abc"})[1]["place"]["lat"] == 28.62
    assert call("GET", "/places", query={"q": "a"})[0] == 400
    assert call("GET", "/places")[0] == 400


def test_place_parsing():
    item = {"Title": "Agra Fort", "SuggestResultItemType": "Place", "Place": {"PlaceId": "p", "Position": [78.02161, 27.17584]}}
    assert geo._place(item) == {"label": "Agra Fort", "place_id": "p", "lat": 27.17584, "lon": 78.02161}
    assert "lat" not in geo._place({"Title": "Sector 62", "Place": {"PlaceId": "q"}})


def test_subscribe_and_sweep_trip(offline, monkeypatch):
    from test_api import FakeSns
    from test_verify import FakeTable

    class Sns(FakeSns):
        def subscribe(self, **kw):
            self.subscribed = kw

    class Table(FakeTable):
        def update_item(self, **kw):
            pass

    table, sns = Table(), Sns()
    monkeypatch.setattr(handlers, "_table", lambda: table)
    monkeypatch.setattr(handlers, "_sns_client", lambda: sns)
    body = {"email": "a@b.co", "depart_time": "06:00", "origin": [28.5, 77.4], "destination": [27.5, 77.4], "vehicle": "bike",
            "label": "Noida → Agra<script>"}
    code, out = call("POST", "/subscribe", body)
    assert code == 200, out
    item = next(v for (pk, sk), v in table.items.items() if sk == "SUB")
    assert json.loads(item["trip"])["vehicle"] == "bike" and item["route_name"] == "Noida → Agrascript"
    handlers._alert_if_foggy(item, datetime(2025, 1, 11, 1, 0))  # runs the routed forecast without error


# ---------- Amazon Location cost: one route call per trip, place lookups cached and counted ----------
def test_route_and_alternatives_share_one_call():
    calls, cache = [], DictCache()

    def calc(o, d, v, alternatives=0):
        calls.append(alternatives)
        return fake_response()

    geo.route([28.5, 77.4], [27.5, 77.4], "car", cache=cache, calculator=calc)
    geo.alternatives([28.5, 77.4], [27.5, 77.4], "car", cache=cache, calculator=calc)
    geo.route([28.5, 77.4], [27.5, 77.4], "car", cache=cache, calculator=calc)
    assert calls == [geo.MAX_ALTERNATIVES]


def test_place_calls_cached_and_counted(monkeypatch):
    store, hits = {}, []

    class Store:
        def get(self, k):
            return store.get(k)

        def put(self, k, v):
            store[k] = v

    def search_nearby(**kw):
        hits.append(kw)
        return {"ResultItems": [{"Title": "Pump"}], "ResponseMetadata": {"x": 1}}

    monkeypatch.setattr(geo, "place_store", lambda ttl: Store())
    monkeypatch.setattr(geo, "_memory", {})
    geo.reset_calls()
    a = geo._call(search_nearby, QueryPosition=[77.40001, 28.5], QueryRadius=5000)
    b = geo._call(search_nearby, QueryPosition=[77.40002, 28.5], QueryRadius=5000)  # same 100 m cell
    geo._memory.clear()
    c = geo._call(search_nearby, QueryPosition=[77.4, 28.5], QueryRadius=5000)  # from the table
    assert len(hits) == 1 and a == b == c and "ResponseMetadata" not in a
    assert geo.calls == {"live": 1, "cached": 2}

    def calculate_routes(**kw):  # routes are never cached here (route() caches packed routes)
        return {}

    geo._call(calculate_routes, Origin=[1, 2])
    assert geo.calls["live"] == 2


def test_api_logs_location_calls(offline, capsys):
    call("POST", "/forecast", {"origin": [28.5, 77.4], "destination": [27.5, 77.4], "vehicle": "car"})
    line = [ln for ln in capsys.readouterr().out.splitlines() if '"location_calls"' in ln][-1]
    assert json.loads(line)["path"] == "/forecast"


# ---------- foggy-morning replay ----------
_real_now = service.now_ist  # captured at import, before the offline fixture swaps it


def test_replay_uses_archived_forecast_and_its_clock(offline, monkeypatch):
    asked = []

    def archive(pts, start, end):
        asked.append((start.isoformat(), end.isoformat()))
        return [synthetic.hourly_block("2026-12-15T00:00", 96, seed=i) for i in range(len(pts))]

    monkeypatch.setattr(openmeteo, "day_ahead_archive", archive)
    monkeypatch.setattr(service, "_replay_memory", {})
    monkeypatch.setattr(service, "now_ist", _real_now)
    body = {"origin": [28.5, 77.4], "destination": [27.5, 77.4], "vehicle": "car", "replay": "2026-12-17"}
    code, out = call("POST", "/forecast", body)
    assert code == 200, out
    assert out["replay"] == {"date": "2026-12-17", "issued": "2026-12-16"}
    assert out["generated_at"] == "2026-12-17T03:00" and out["times"][0] == "2026-12-17T03:00"
    call("POST", "/forecast", body)
    assert asked == [("2026-12-15", "2026-12-18")]  # built once, then from the cache
    assert service.replay is None and not geo.long_cache  # never leaks into the next request
    code, out = call("POST", "/forecast", {**body, "replay": "2025-01-01"})  # unknown dates are today's forecast
    assert code == 200 and "replay" not in out
