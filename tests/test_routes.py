"""The feature route registry (src/kohra/routes.py) and the web plug-in points."""
import json
import os
import re

import pytest
from kohra import routes

import handlers

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


@pytest.fixture
def registry():
    """Fresh registry per test; feature routes registered at import come back afterwards."""
    saved = dict(routes._ROUTES)
    routes._clear()
    yield routes
    routes._clear()
    routes._ROUTES.update(saved)


def call(method, path, body=None, query=None):
    ev = {"requestContext": {"http": {"method": method}}, "rawPath": path, "body": json.dumps(body) if body else None,
          "queryStringParameters": query}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


def test_registered_route_is_served(registry):
    @registry.route("POST", "/echo", feature="demo")
    def echo(req):
        return {"got": req.body, "q": req.query}

    assert call("POST", "/echo", {"a": 1}, {"x": "y"}) == (200, {"got": {"a": 1}, "q": {"x": "y"}})
    assert call("GET", "/echo")[0] == 404  # method matters


def test_status_tuple_path_params_and_errors(registry):
    registry.register("GET", "/thing/{tid}", lambda req: (201, {"id": req.params["tid"]}))

    def bad(req):
        raise ValueError("nope")

    registry.register("POST", "/bad", bad)
    assert call("GET", "/thing/abc") == (201, {"id": "abc"})
    assert call("GET", "/thing/abc/more")[0] == 404
    assert call("POST", "/bad") == (400, {"error": "nope"})


def test_core_routes_win_and_duplicates_raise(registry):
    registry.register("GET", "/routes", lambda req: {"hijacked": True})
    code, body = call("GET", "/routes")
    assert code == 200 and "hijacked" not in body
    registry.register("GET", "/x", lambda req: {})
    with pytest.raises(ValueError):
        registry.register("GET", "/x", lambda req: {"other": 1})


def test_features_env_switch(registry, monkeypatch):
    registry.register("GET", "/a", lambda req: {"a": 1}, feature="ask-kohra")
    registry.register("GET", "/h", lambda req: {"h": 1}, feature="hill-mode")
    monkeypatch.delenv("FEATURES", raising=False)
    assert call("GET", "/features") == (200, {"features": ["ask-kohra", "hill-mode"]})
    monkeypatch.setenv("FEATURES", "hill-mode")
    assert call("GET", "/a")[0] == 404
    assert call("GET", "/h")[0] == 200
    assert call("GET", "/features")[1] == {"features": ["hill-mode"]}
    assert registry.known_path("/h") and not registry.known_path("/a")


def test_web_plug_in_points():
    html = open(os.path.join(ROOT, "web", "index.html"), encoding="utf-8").read()
    for mount in ("plan-extras", "ride-extras", "how-extras"):
        assert f'id="{mount}"' in html
    assert "window.KOHRA_FEATURES = [" in html
    # every listed feature ships both files
    listed = re.search(r"window\.KOHRA_FEATURES = \[(.*?)\];", html, re.S).group(1)
    for name in re.findall(r'"([\w-]+)"', listed):
        for f in (f"{name}.i18n.js", f"{name}.js"):
            assert os.path.exists(os.path.join(ROOT, "web", "features", f)), f
        # strings the feature uses are defined for both languages (once under en, once under hi)
        js = open(os.path.join(ROOT, "web", "features", f"{name}.js"), encoding="utf-8").read()
        strings = open(os.path.join(ROOT, "web", "features", f"{name}.i18n.js"), encoding="utf-8").read()
        for key in set(re.findall(r'\bt\("(\w+)"', js)):
            assert len(re.findall(rf'(?:^|[\s{{,]){key}\s*:', strings, re.M)) >= 2, f"{name}: {key} needs en and hi"
    app = open(os.path.join(ROOT, "web", "app.js"), encoding="utf-8").read()
    ride = open(os.path.join(ROOT, "web", "ride.js"), encoding="utf-8").read()
    for ev in ("forecast", "view", "lang"):
        assert f'Kohra.emit("{ev}"' in app
    for ev in ("ride:start", "ride:position", "ride:fogzone", "ride:arrive", "ride:end"):
        assert f'Kohra.emit("{ev}"' in ride
