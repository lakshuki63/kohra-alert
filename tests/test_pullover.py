"""Pull-over plan: dense stretch, clearing hour, stop choice (no network)."""
import pytest

from kohra import pullover as po

CLEAR, DENSE, VERY = 4, 1, 0


def result(bands, kms=None, depart=0, n_hours=None):
    """A /forecast-shaped result: one point per row of bands, 1 h of driving per 40 km."""
    kms = kms or [i * 40 for i in range(len(bands))]
    n = n_hours or len(bands[0])
    times = [f"2026-12-20T{h:02d}:00" for h in range(n)]
    pts = [{"lat": 28.0 + k / 100, "lon": 77.0 + k / 100, "km": k, "eta_h": k / 40} for k in kms]
    return {"points": pts, "times": times, "bands": bands, "speed_kmh": 40,
            "departures": [{"time": times[depart]}], "planned": {"time": times[depart]}}


def test_no_fog_no_plan():
    r = result([[CLEAR] * 6] * 4)
    p = po.plan(r, finder=lambda *_: pytest.fail("no search without fog"))
    assert p["fog"] is None and p["stops"] == []


def test_dense_stretch_uses_arrival_hour():
    # point 2 (km 80) is dense only at hour 2, which is when the driver gets there
    bands = [[CLEAR] * 6, [CLEAR] * 6, [CLEAR, CLEAR, DENSE, CLEAR, CLEAR, CLEAR], [CLEAR] * 6]
    s = po.dense_stretch(result(bands), 0)
    assert (s["from_km"], s["to_km"], s["hour"]) == (60, 100, 2)
    # leaving an hour later, the fog has lifted by the time you arrive
    assert po.dense_stretch(result(bands), 1) is None


def test_clear_hour_waits_for_the_whole_stretch():
    bands = [[CLEAR] * 8, [CLEAR] * 8,
             [CLEAR, CLEAR, DENSE, DENSE, CLEAR, CLEAR, CLEAR, CLEAR],          # km 80, reached hour 2
             [CLEAR, CLEAR, CLEAR, VERY, VERY, CLEAR, CLEAR, CLEAR]]            # km 120, reached hour 3
    r = result(bands)
    s = po.dense_stretch(r, 0)
    assert (s["from_km"], s["to_km"], s["band"]) == (60, 120, VERY)
    # leave the stop at 3: km 80 clear at 3 but km 120 at 4 is still very dense; leave at 4: clear at 4 and 5
    assert po.clear_hour(r, s) == 4


def test_clear_hour_none_when_fog_outlasts_forecast():
    bands = [[CLEAR] * 4, [DENSE] * 4]
    r = result(bands)
    assert po.clear_hour(r, po.dense_stretch(r, 0)) is None


def test_search_kms_before_the_fog():
    assert po.search_kms(50) == [42, 30, 10]
    assert po.search_kms(12) == [4]
    assert po.search_kms(5) == []


def test_at_km_interpolates():
    pts = [{"lat": 28.0, "lon": 77.0, "km": 0, "eta_h": 0}, {"lat": 29.0, "lon": 78.0, "km": 100, "eta_h": 2}]
    assert po.at_km(pts, 25) == {"lat": 28.25, "lon": 77.25, "km": 25, "eta_h": 0.5}


def item(name, cat, d, lat=28.1, lon=77.1):
    return {"name": name, "categories": [cat], "distance_m": d, "lat": lat, "lon": lon}


def test_kind():
    assert po.kind(item("Indian Oil", "petrol-gasoline_station", 1)) == "fuel"
    assert po.kind(item("Jewar Toll Plaza", "tollbooth", 1)) == "toll"
    assert po.kind(item("Desi Dhaba", "restaurant", 1)) == "dhaba"
    assert po.kind(item("Cycle Stand", "parking_lot", 1)) is None


def test_pick_prefers_fuel_then_dhaba_and_never_repeats():
    t1, t2 = {"km": 42, "eta_h": 1.0}, {"km": 30, "eta_h": 0.7}
    shared = item("Indian Oil", "petrol-gasoline_station", 1800)
    found = [
        (t1, [item("Desi Dhaba", "restaurant", 100, 28.2), shared]),
        (t2, [shared, item("Jewar Toll Plaza", "tollbooth", 50, 28.3)]),
    ]
    out = po.pick(found)
    assert [s["name"] for s in out] == ["Indian Oil", "Jewar Toll Plaza"]
    assert [s["km"] for s in out] == [42, 30]


def test_plan_end_to_end():
    bands = [[CLEAR] * 10 for _ in range(5)]
    for h in range(0, 6):
        bands[3][h] = DENSE  # km 120 (road km 100-140) is dense until 06:00
    r = result(bands)
    calls = []

    def finder(lat, lon):
        calls.append((lat, lon))
        return [item(f"Pump {len(calls)}", "petrol-gasoline_station", 300, lat, lon)]

    p = po.plan(r, finder)
    assert p["fog"] == {"from_km": 100, "to_km": 140, "band": DENSE, "arrive": "2026-12-20T02:30"}
    assert p["clear"] == "2026-12-20T06:00" and p["clears_in_forecast"]
    assert len(calls) == 3 and len(p["stops"]) == 3
    first = p["stops"][0]
    assert first["km"] == 92 and first["arrive"] == "2026-12-20T02:18" and first["wait_min"] == 222
    assert "eta_h" not in first


def test_plan_fog_at_start_waits_there():
    bands = [[DENSE, DENSE, CLEAR, CLEAR], [CLEAR] * 4]
    p = po.plan(result(bands), finder=lambda *_: pytest.fail("nothing to search before km 0"))
    assert p["wait_at_start"] and p["clear"] == "2026-12-20T02:00" and p["stops"] == []


def test_plan_survives_a_failed_search():
    bands = [[CLEAR] * 6 for _ in range(4)]
    bands[3] = [DENSE] * 6

    def finder(lat, lon):
        raise RuntimeError("places down")

    p = po.plan(result(bands), finder)
    assert p["fog"]["from_km"] == 100 and p["stops"] == [] and p["stops_error"]


def test_lpg_dealers_are_not_fuel_stops():
    assert po.kind(item("Indane Gas Agency", "petrol-gasoline_station", 1)) is None
    assert po.kind(item("Indane", "petrol-gasoline_station", 1)) is None
    assert po.kind(item("Bharat Petroleum", "petrol-gasoline_station", 1)) == "fuel"
