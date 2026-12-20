"""Co-pilot here-tools: position-aware answers (kohra.here), with forecast and places faked.

The scenario is the live bug report: a car at km 80 of Greater Noida -> Agra, fog from km 90 to 150.
"""
import json
from datetime import datetime

import pytest
from kohra import ask_kohra, copilot, geo, here, safest

import handlers

T0 = datetime(2026, 12, 19, 22, 0)
TRIP = {"origin": [28.47, 77.5], "destination": [27.18, 78.01], "vehicle": "car", "label": "Greater Noida → Agra",
        "depart": "2026-12-19T22:00"}


def make_result(fog_from=90, fog_to=150, fog_hours=6, total=230, band=1):
    kms = list(range(0, total + 1, 10))
    pts = [{"lat": 28.47 - k * 0.0056, "lon": 77.5 + k * 0.0022, "km": k, "eta_h": k / 80, "limit_kmh": 100} for k in kms]
    times = [f"2026-12-{19 + (22 + h) // 24}T{(22 + h) % 24:02d}:00" for h in range(30)]
    bands = [[band if fog_from <= k <= fog_to and h < fog_hours else 4 for h in range(30)] for k in kms]
    safe = [[30 if b <= 2 else 100 for b in row] for row in bands]
    dense = [[0.6 if b <= 1 else 0.05 for b in row] for row in bands]
    deps = [{"time": times[0], "risk": 0.6, "alert": True, "worst_km": 90}]
    return {"points": pts, "times": times, "bands": bands, "safe_kmh": safe, "dense": dense,
            "departures": deps, "planned": None, "vehicle": "car"}


def make_route(total=230, roads=None):
    path = [[28.47 - k * 0.0056, 77.5 + k * 0.0022, float(k), k * 45.0, 100] for k in range(0, total + 1)]
    return {"path": path, "roads": roads if roads is not None else [
        [0, 20, "local", "S K Road", "एसके रोड", None, 70],
        [20, 230, "expressway", "Yamuna Expressway", None, None, 100]], "distance_km": total, "duration_min": 173}


def place_at(km, name, cats, off=0.0):
    r = make_route()
    p = r["path"][km]
    return {"name": name, "lat": p[0] + off, "lon": p[1], "categories": cats}


PLACES = [
    place_at(24, "Indian Oil", ["petrol-gasoline_station"]),  # behind the rider: must never be suggested
    place_at(84, "HP Petrol Pump", ["petrol-gasoline_station"]),
    place_at(88, "Jewar Toll Plaza", ["tollbooth"]),
    place_at(100, "Baba Dhaba", ["restaurant"]),
    place_at(95, "Indane Gas Agency", ["petrol-gasoline_station"]),  # LPG dealer, not a pump
    place_at(110, "Far Away Pump", ["petrol-gasoline_station"], off=0.05),  # ~5 km off the road
    place_at(70, "Kalyan Hospital", ["hospital"]),
    place_at(92, "Police Chowki", ["police_box"]),
]


def finder(lat, lon, cats, radius_m=5000):
    return [p for p in PLACES if set(p["categories"]) & set(cats)]


def ride(km=80.0, speed=None, **kw):
    return here.Ride(make_route(), make_result(**kw), {"km": km, "speed_kmh": speed, "at": T0})


# ---------- pure ----------
def test_fog_ahead_from_current_km():
    o = here.fog_ahead(ride())
    assert o["fog_ahead"] and not o["inside"]
    assert (o["start_km"], o["end_km"], o["km_to_start"]) == (85, 155, 5)
    assert o["length_km"] == 70 and o["minutes_to_reach"] == 4
    assert o["minutes_to_cross"] == 140  # 70 km at the 30 km/h safe speed
    assert o["clears_by"] is not None
    s = here.say_fog(o, False)
    assert s.startswith("Fog starts 5 km ahead") and "driver" not in s


def test_fog_inside_and_none():
    o = here.fog_ahead(ride(km=120))
    assert o["inside"] and o["km_to_end"] == 35
    assert here.say_fog(o, False).startswith("You are in fog until km 155")
    assert not here.fog_ahead(ride(km=200))["fog_ahead"]
    assert "कोहरे" in here.say_fog(here.fog_ahead(ride(km=120)), True)


def test_nearby_only_looks_ahead():
    o = here.nearby(ride(), "fuel", finder)
    names = [p["name"] for p in o["places"]]
    assert names == ["HP Petrol Pump"]  # not km 24 (behind), not the LPG dealer, not 5 km off the road
    assert o["places"][0]["km_ahead"] == 4 and o["places"][0]["fog"] == "before_fog"
    assert here.say_nearby(o, False) == "Nearest is HP Petrol Pump, 4 km ahead, before the fog."
    food = here.nearby(ride(), "food", finder)
    assert food["places"][0]["name"] == "Baba Dhaba" and food["places"][0]["fog"] == "in_fog"


def test_can_stop_is_a_fixed_rule():
    r = ride()
    road = here.road_here(r)
    assert road["class"] == "expressway" and road["name"] == "Yamuna Expressway"
    o = here.can_stop(r, road, here.nearby(r, "rest", finder))
    s = here.say_stop(o, False)
    assert s.startswith("No, do not stop on the shoulder of this expressway")
    assert "HP Petrol Pump at km 84, 4 km ahead" in s and "km/h" not in s
    local = here.Ride(make_route(), make_result(), {"km": 10, "at": T0})
    o = here.can_stop(local, here.road_here(local), None)
    assert here.say_stop(o, False).startswith("Yes, but pull fully off the road")
    # unknown road (old cached route): the safer highway answer
    old = here.Ride(make_route(roads=[]), make_result(), {"km": 10, "at": T0})
    assert here.can_stop(old, here.road_here(old), None)["rule"] == "highway_no_shoulder"


def test_eta_adds_fog_delay():
    o = here.eta(ride(), "Greater Noida → Agra")
    assert o["destination"] == "Agra" and o["km_left"] == 150
    assert o["fog_delay_min"] > 60
    assert here.say_eta(o, False).startswith("Agra is 150 km away")


def test_emergency_ahead_or_behind():
    o = here.emergency(ride(), finder)
    assert o["hospital"]["name"] == "Kalyan Hospital" and o["hospital"]["direction"] == "behind"
    assert o["police"]["direction"] == "ahead"
    assert here.say_emergency(o, False).startswith("Call 112")


def test_weather_bike_wind_chill():
    r = here.Ride(make_route(), make_result(), {"km": 100, "speed_kmh": 60, "at": T0})
    hourly = [{"time": ["2026-12-19T22:00"], "temperature_2m": [8.0], "wind_speed_10m": [6.0]} for _ in r.result["points"]]
    aq = [{"time": ["2026-12-19T22:00"], "pm2_5": [140.0]} for _ in r.result["points"]]
    o = here.weather(r, hourly, aq, "bike")
    assert o["temp_c"] == 8 and o["feels_like_c"] < 8 and o["air"] == "very_poor" and o["dense_fog_chance"] == "60%"
    car = here.weather(r, hourly, aq, "car")
    assert car["feels_like_c"] is None
    assert here.say_weather(car, False, "car").startswith("It is 8°C here now. This hour: visibility forecast 50 to 200 m, dense-fog chance 60%.")


@pytest.mark.parametrize("q,tool", [
    ("nearest petrol pump", ("nearby", {"kind": "fuel"})),
    ("temperature now", ("weather_here", {})),
    ("till where is the fog", ("fog_ahead", {})),
    ("can I stop at the side of the road here", ("can_stop_here", {})),
    ("nearest dhaba", ("nearby", {"kind": "food"})),
    ("how far to Agra", ("eta", {})),
    ("is this an expressway", ("road_here", {})),
    ("what's the weather", ("weather_here", {})),
    ("which way is safer?", ("compare_routes", {})),
    ("I had an accident", ("emergency", {})),
    ("safest place to wait", ("nearby", {"kind": "rest"})),
    ("सबसे पास पेट्रोल पंप", ("nearby", {"kind": "fuel"})),
    ("अभी तापमान कितना है", ("weather_here", {})),
    ("कोहरा कहाँ तक है", ("fog_ahead", {})),
    ("क्या मैं यहाँ सड़क किनारे रुक सकता हूँ", ("can_stop_here", {})),
    ("पास में ढाबा", ("nearby", {"kind": "food"})),
    ("आगरा कितनी दूर है", ("eta", {})),
    ("क्या यह एक्सप्रेसवे है", ("road_here", {})),
])
def test_intents(q, tool):
    assert here.intent(q) == tool


def test_no_intent_for_speed_or_chat():
    assert here.intent("how fast can I go in the fog") is None
    assert here.intent("tell me a joke") is None


# ---------- /ask without any model ----------
@pytest.fixture
def no_models(monkeypatch):
    class Off(ask_kohra.ModelClient):
        name = "off"

        def configured(self):
            return False

    monkeypatch.setattr(ask_kohra, "bedrock", Off())
    monkeypatch.setattr(ask_kohra, "llm", Off())
    monkeypatch.delenv("FEATURES", raising=False)
    real = copilot.Toolbox.__init__

    def init(self, trip, lang, **kw):
        real(self, trip, lang, now=T0, here_pos=kw.get("here_pos"), finder=finder,
             ride_builder=lambda body: (make_route(), make_result()),
             sharer=lambda body: {"url": "https://x/track.html#a", "email": None})

    monkeypatch.setattr(copilot.Toolbox, "__init__", init)


def ask(q, lang="en", speed=0):
    ctx = {"trip": TRIP, "vehicle": "car", "here": {"km": 80, "speed_kmh": speed, "at": "2026-12-19T22:00", "lat": 28.02, "lon": 77.68}}
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/ask", "body": json.dumps({"text": q, "lang": lang, "context": ctx})}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


def test_ask_answers_the_live_bug_questions_without_a_model(no_models):
    st, out = ask("nearest petrol pump")
    assert st == 200 and out["answer"].startswith("Nearest is HP Petrol Pump, 4 km ahead") and out["tools"] == ["nearby"]
    assert out["actions"][0]["type"] == "places"
    _, out = ask("can I stop at the side of the road here")
    assert out["answer"].startswith("No, do not stop on the shoulder") and "30 km/h" not in out["answer"]
    _, out = ask("till where is the fog")
    assert "The driver" not in out["answer"] and out["answer"].count("km 155") <= 1
    _, out = ask("I crashed, help me")
    assert out["actions"][0]["type"] == "emergency" and any(a["type"] == "share" for a in out["actions"])


def test_ask_moving_is_two_sentences(no_models):
    _, out = ask("nearest petrol pump", speed=70)
    assert len([s for s in out["answer"].split(".") if s.strip()]) <= 2


def test_ask_hindi(no_models):
    _, out = ask("सबसे पास पेट्रोल पंप", lang="hi")
    assert out["answer"].startswith("सबसे पास HP Petrol Pump है, 4 किमी आगे")


def test_stop_rule_never_reaches_bedrock(monkeypatch, no_models):
    class Boom(ask_kohra.BedrockClient):
        def configured(self):
            return True

        def answer(self, *a, **k):
            raise AssertionError("the model must not be asked")

    monkeypatch.setattr(ask_kohra, "bedrock", Boom("m"))
    _, out = ask("can I park here on the roadside")
    assert out["answer"].startswith("No, do not stop")


def test_model_third_person_is_rejected():
    with pytest.raises(RuntimeError):
        ask_kohra._checked("The driver is currently at km 80.", {})
    assert ask_kohra.dedupe("Fog ahead. Fog ahead. Slow down.") == "Fog ahead. Slow down."


# ---------- proactive ----------
def test_ahead_suggests_stop_before_fog():
    tb = copilot.Toolbox(TRIP, "en", now=T0, here_pos={"km": 75, "at": T0}, finder=finder,
                         ride_builder=lambda body: (make_route(), make_result()))
    out = here.ahead({"what": "fog"}, toolbox=(tb, "en"))
    assert out["stop"]["name"] == "HP Petrol Pump"  # fuel first, before the fog
    assert out["say"].startswith("Dense fog in 10 km, for 70 km") and out["say"].endswith("Say yes or no.")


# ---------- routes ----------
def test_road_rows_from_spans():
    resp = {"Routes": [{"Legs": [{"Geometry": {"LineString": [[77.5, 28.47], [77.5, 28.48], [77.5, 28.49], [77.5, 28.50]]},
            "VehicleLegDetails": {"Spans": [
                {"GeometryOffset": 0, "TypicalDuration": 60, "SpeedLimit": {"MaxSpeed": 50}, "RoadAttributes": ["BuiltUpArea"],
                 "Names": [{"Language": "en", "Value": "S K Road"}]},
                {"GeometryOffset": 1, "TypicalDuration": 60, "SpeedLimit": {"MaxSpeed": 100}, "RoadAttributes": ["Motorway"],
                 "Names": [{"Language": "en", "Value": "Yamuna Expressway"}]},
                {"GeometryOffset": 2, "TypicalDuration": 60, "SpeedLimit": {"MaxSpeed": 100}, "RoadAttributes": ["Motorway", "Bridge"],
                 "Names": [{"Language": "en", "Value": "Yamuna Expressway"}]}]}}]}]}
    roads = []
    geo.build_path(resp, 0, roads)
    assert [r[2] for r in roads] == ["local", "expressway"]  # the bridge span merges into the expressway row
    assert geo.road_at(roads, 2.5)["name"] == "Yamuna Expressway"
    assert geo.road_class({"RouteNumbers": [{"Value": "NH-19"}]}) == "national_highway"


def test_safest_scores_and_ranks():
    foggy, clear = make_result(), make_result(fog_hours=0)
    r0, r1 = {**make_route(), "alt": 0, "route_id": "a"}, {**make_route(), "alt": 1, "route_id": "b"}
    out = safest.compare([r0, r1], lambda r: foggy if r["alt"] == 0 else clear)
    assert out["safest"] == 1 and not out["similar"]
    assert out["routes"][0]["fog_km"] == 70 and out["routes"][1]["fog_km"] == 0
    # same roads: the labels still differ
    assert out["routes"][0]["label"] != out["routes"][1]["label"]
    assert safest.say(out, False).startswith("Safest is via Yamuna Expressway")
    assert "under 500 m" in safest.say(out, False)


def test_ride_hides_pre_trip_tools():
    riding = copilot.Toolbox(TRIP, "en", now=T0, here_pos={"km": 35, "at": T0})
    names = {s["toolSpec"]["name"] for s in riding.specs()}
    assert "find_safe_stop" not in names and "replan" not in names and "nearby" in names
    planning = copilot.Toolbox(TRIP, "en", now=T0)
    assert "find_safe_stop" in {s["toolSpec"]["name"] for s in planning.specs()}


def test_very_dense_inside_says_consider_stopping():
    o = here.fog_ahead(ride(km=120, band=0))
    s = here.say_fog(o, False)
    assert "Consider stopping" in s and "minutes" not in s


def test_ahead_uses_the_screen_zone():
    tb = copilot.Toolbox(TRIP, "en", now=T0, here_pos={"km": 75, "at": T0}, finder=finder,
                         ride_builder=lambda body: (make_route(), make_result(fog_from=0, fog_to=230)))
    out = here.ahead({"what": "fog", "zone": {"start_km": 87, "end_km": 120, "band": 1, "safe_kmh": 30}}, toolbox=(tb, "en"))
    assert out["fog"]["km_to_start"] == 12 and out["fog"]["length_km"] == 33
    assert out["stop"]["name"] == "HP Petrol Pump"



def test_similar_fog_no_star():
    a, b = make_result(fog_from=90, fog_to=150), make_result(fog_from=90, fog_to=140)  # 70 vs 60 km: < 15 % apart
    r0 = {**make_route(), "alt": 0, "route_id": "a", "distance_km": 230}
    r1 = {**make_route(), "alt": 1, "route_id": "b", "distance_km": 240}
    out = safest.compare([r0, r1], lambda r: a if r["alt"] == 0 else b)
    assert out["similar"] and out["safest"] is None and not any(r["safest"] for r in out["routes"])
    assert safest.say(out, False).startswith("All roads have similar fog; take the fastest")
    labels = [r["label"] for r in out["routes"]]
    assert labels[0] != labels[1] and labels[0].endswith("shorter")


def test_labels_use_a_distinct_road():
    r0 = {**make_route(roads=[[0, 200, "expressway", "Yamuna Expressway", None, None, 100], [200, 230, "national_highway", "NH-19", None, "NH-19", 80]]), "alt": 0}
    r1 = {**make_route(roads=[[0, 200, "expressway", "Yamuna Expressway", None, None, 100], [200, 230, "state_highway", "Mathura Road", None, "SH-33", 80]]), "alt": 1}
    out = safest.compare([r0, r1], lambda r: make_result())
    assert {r["label"] for r in out["routes"]} == {"via NH-19", "via Mathura Road"}


def test_eta_uses_ride_clock_and_screen_estimate():
    r = here.Ride(make_route(), make_result(), {"km": 134, "at": datetime(2026, 12, 20, 5, 50), "left_h": 1.5, "left_km": 96})
    o = here.eta(r, "Greater Noida → Agra")
    assert o["arrive_at"] == "07:20" and o["km_left"] == 96 and o["clock"] == "05:50"
    assert here.clean_here({"km": 3, "clock": "2026-12-20T05:50"})["at"] == datetime(2026, 12, 20, 5, 50)


def test_wait_out_fog_inside_and_no_exits(no_models):
    PLACES.append(place_at(81, "Jewar Toll Plaza-Exit", ["tollbooth"]))
    try:
        _, out = ask("safe place to wait out the fog", speed=0)
        assert "Exit" not in out["answer"]
        assert out["answer"].startswith("Fog starts at km 85. Wait it out at HP Petrol Pump, 4 km ahead, before the fog.")
        ctx_km = 120
        PLACES.append(place_at(121, "Highway Dhaba", ["restaurant"]))
        ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/ask", "body": json.dumps({"text": "safe place to wait out the fog", "lang": "en",
              "context": {"trip": TRIP, "here": {"km": ctx_km, "at": "2026-12-19T22:00"}}})}
        o = json.loads(handlers.api_handler(ev)["body"])
        assert o["answer"].startswith("You're already in fog; the nearest place to pull in is")
    finally:
        del PLACES[8:]


def test_devanagari_question_gets_hindi(no_models):
    _, out = ask("सबसे पास पेट्रोल पंप", lang="en")
    assert out["lang"] == "hi" and out["answer"].startswith("सबसे पास")


def test_one_paid_search_per_question():
    n = []

    def counting(lat, lon, cats, radius_m=5000):
        n.append((round(lat, 4), round(lon, 4), radius_m))
        return finder(lat, lon, cats, radius_m)

    r = ride()
    here.nearby(r, "rest", counting, ahead_km=40)
    here.nearby(r, "rest", counting, ahead_km=40)
    here.emergency(r, counting)
    assert len(n) == 3 and n[0] == n[1]  # same 5 km mark, so the 1 h place cache is shared
    assert all(c[2] <= here.MAX_RADIUS_M for c in n)


def test_one_duration_format():
    assert here.dur(259) == "4 h 19 min" and here.dur(45) == "45 min" and here.dur(120) == "2 h"
    assert here.dur(152, True) == "2 घंटे 32 मिनट" and here.dur(5, True) == "5 मिनट"


def test_say_ahead_calls_under_50_m_very_dense():
    from kohra.here import say_ahead
    fog = {"km_to_start": 10, "length_km": 10, "visibility": "very_dense"}
    assert say_ahead(fog, None, False).startswith("Very dense fog in 10 km, for 10 km, visibility under 50 m.")
    assert "बहुत घना कोहरा" in say_ahead(fog, None, True)
    assert say_ahead({**fog, "visibility": "dense"}, None, False).startswith("Dense fog in 10 km")
