"""Kohra Co-pilot: Ask Kohra can act, through Amazon Bedrock tool use (feature "copilot").

/ask takes the trip in context.trip ({origin, destination, vehicle, label, depart,
contact_id?, email?}). With it, and only on Bedrock, the model may call:

  replan(depart_time)   the /forecast logic again for the same road, leaving at that time
  find_safe_stop()      the pull-over plan (kohra.pullover) for the selected departure
  share_trip()          a Safe Arrival live link; emails the family contact only if confirmed
  set_alert(time)       the existing fog alert (SNS email subscription) for that departure time

At most MAX_ROUNDS rounds of tool calls inside BUDGET_S seconds. The browser does the UI
side of each call (shows the new forecast, the stops, the link): /ask returns them as
`actions`. Every speed, percentage and clock time in the final answer must appear in
the app's own numbers (trip facts or tool results); if not, or if the model fails after a
tool already ran, the answer is built from the tool results by fixed rules instead.
Groq and the rules never get tools and answer as before.

Once a tool has run, the reply is always the rule sentence built from its result
(`worded_by: "rules"` in /ask): the model picks the action and its time, the app says what
happened. Checking numbers alone was not enough (see converse()).
"""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timedelta

from kohra import geo, here, routes

FEATURE = "copilot"
MAX_ROUNDS = 2
BUDGET_S = 8.0
MIN_LEFT_S = 1.0     # don't start a model call with less than this left
DEPART_WINDOW_H = 18  # service.DEPARTURE_HOURS
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
ID_RE = re.compile(r"[A-Za-z0-9_-]{16,40}\Z")
HHMM_RE = re.compile(r"(\d{1,2}):(\d{2})")


def _spec(name, description, props=None, required=()):
    return {"toolSpec": {"name": name, "description": description, "inputSchema": {"json": {
        "type": "object", "properties": props or {}, "required": list(required)}}}}


SPECS = {
    "replan": (None, _spec(
        "replan", "Forecast the same trip again for leaving at another time today or tomorrow, and show it in the app. "
        "Use when the driver asks what happens if they leave at another time.",
        {"depart_time": {"type": "string", "description": "Departure time, 24-hour HH:MM, India time (IST)"}}, ["depart_time"])),
    "find_safe_stop": ("pull-over", _spec(
        "find_safe_stop", "Find safe places (fuel station, dhaba, toll plaza) to wait before the dense fog on this trip, "
        "and when the fog should clear. Use when the driver asks where to stop or wait.")),
    "share_trip": ("safe-arrival", _spec(
        "share_trip", "Make a live link of this trip for family. It is emailed only to a family contact who has "
        "confirmed. Use when the driver asks to share the trip or tell family.")),
    "set_alert": (None, _spec(
        "set_alert", "Watch this trip every day for a departure at the given time, and email the driver a warning "
        "in the hours before it if dense fog is forecast. Use when the driver asks for a fog alert or reminder.",
        {"time": {"type": "string", "description": "The time the driver plans to LEAVE (not when to send the email), "
                  "24-hour HH:MM, India time (IST). If they name no time, use the selected departure's time."}}, ["time"])),
    # Position-aware tools (kohra.here): they use the driver's current km and look ahead only.
    "fog_ahead": (here.FEATURE, _spec(
        "fog_ahead", "The next fog stretch from where the driver is now: where it starts and ends, how long it takes "
        "to reach and to cross, and when it should clear. Use for 'till where is the fog', 'how long is the fog'.")),
    "nearby": (here.FEATURE, _spec(
        "nearby", "The nearest 3 places of one kind AHEAD on the route (next 40 km), with distance, and whether they "
        "are before or inside the fog. Use for petrol pump, dhaba, food, tea, toilet, hospital, police, EV charger, "
        "or a safe place to wait.",
        {"kind": {"type": "string", "enum": list(here.KINDS), "description": "fuel, food (dhaba, restaurant, tea), "
                  "rest (safe place to stop or wait), toilet, hospital, police, ev (EV charger)"}}, ["kind"])),
    "weather_here": (here.FEATURE, _spec(
        "weather_here", "Temperature, feels-like on a bike, dense-fog chance this hour and air quality where the "
        "driver is now.")),
    "road_here": (here.FEATURE, _spec(
        "road_here", "The road the driver is on now: expressway, national or state highway or local road, its "
        "name and speed limit.")),
    "can_stop_here": (here.FEATURE, _spec(
        "can_stop_here", "Whether the driver may stop at the side of the road here, and the next safe place if not. "
        "Always use this for any question about stopping or parking here or on the roadside.")),
    "eta": (here.FEATURE, _spec(
        "eta", "Distance left and arrival time, including the fog slowdown. Use for 'how far', 'when will I reach'.")),
    "emergency": (here.FEATURE, _spec(
        "emergency", "Accident or emergency: nearest hospital and police within 20 km, shows the 112 call button and "
        "shares the live location with family.")),
    "compare_routes": ("safest-route", _spec(
        "compare_routes", "Compare the 2-3 road routes for this trip by fog at the selected departure and say which "
        "is safest. Use for 'which way is safer', 'is there a better route'.")),
}

RIDE_HIDDEN = {"replan", "find_safe_stop", "set_alert"}

PROMPT = (
    "\n\nYou can also act with tools: replan (another departure time), find_safe_stop (where to wait out fog), "
    "share_trip (live link for family), set_alert (email fog alert), and, for where the driver is now: "
    "fog_ahead, nearby(kind), weather_here, road_here, can_stop_here, eta, emergency, compare_routes. Call a tool "
    "when the question needs it; any question about stopping here must use can_stop_here. After a tool, answer from its result: use its numbers, place names and times exactly as given, "
    "never compute or invent new ones. Never read out a link: say it is on the screen. "
    "Do not write your reasoning; reply with the answer only."
)


# ---------- input ----------
def _point(v):
    try:
        lat, lon = float(v[0]), float(v[1])
    except (TypeError, ValueError, IndexError, KeyError):
        return None
    return [lat, lon] if geo.in_india(lat, lon) else None


def clean_trip(raw) -> dict | None:
    """The trip the browser is showing, or None if it is not a usable real-road trip."""
    if not isinstance(raw, dict):
        return None
    origin, destination = _point(raw.get("origin")), _point(raw.get("destination"))
    vehicle = raw.get("vehicle") if raw.get("vehicle") in geo.VEHICLES else "car"
    if not origin or not destination:
        return None
    out = {"origin": origin, "destination": destination, "vehicle": vehicle,
           "label": re.sub(r"[\x00-\x1f<>]", "", str(raw.get("label") or ""))[:80]}
    try:
        out["depart"] = datetime.fromisoformat(str(raw.get("depart") or "")[:16]).strftime("%Y-%m-%dT%H:%M")
    except ValueError:
        out["depart"] = None
    if raw.get("route") in (1, 2):
        out["route"] = raw["route"]
    if isinstance(raw.get("contact_id"), str) and ID_RE.match(raw["contact_id"]):
        out["contact_id"] = raw["contact_id"]
    email = str(raw.get("email") or "").strip()
    if len(email) <= 254 and EMAIL_RE.fullmatch(email):
        out["email"] = email
    return out


def next_time(hhmm: str, now: datetime) -> datetime:
    """The next HH:MM (IST) from now; raises ValueError for a bad time."""
    m = HHMM_RE.fullmatch(str(hhmm).strip()) or HHMM_RE.search(str(hhmm))
    if not m or int(m[1]) > 23 or int(m[2]) > 59:
        raise ValueError("time must be HH:MM")
    t = now.replace(hour=int(m[1]), minute=int(m[2]), second=0, microsecond=0)
    return t if t >= now - timedelta(minutes=59) else t + timedelta(days=1)


def _pct(p) -> str:
    return f"{round(p * 100)}%"


def _hhmm(iso) -> str | None:
    return iso[11:16] if iso else None


# ---------- tools ----------
class Toolbox:
    """Runs the tools for one /ask. Collects browser actions, numbers for the check, and rule summaries."""

    def __init__(self, trip, lang, now=None, forecaster=None, planner=None, sharer=None, subscriber=None,
                 here_pos=None, finder=None, ride_builder=None, weather_fetcher=None, comparer=None):
        from kohra import service

        self.trip, self.lang = trip, lang
        self.now = (now or service.now_ist()).replace(tzinfo=None)
        self.here = here_pos
        self.finder = finder or here.search
        self.ride_builder = ride_builder or _ride_build
        self.weather_fetcher = weather_fetcher or _weather
        self.comparer = comparer or _compare
        self._ride = None
        self._done = {}
        self.forecaster = forecaster or _forecast
        self.planner = planner or _plan
        self.sharer = sharer or _share
        self.subscriber = subscriber or _subscribe
        self.actions, self.summaries, self.results, self.calls = [], [], [], []

    def specs(self) -> list:
        # While riding, the pre-trip tools (another departure, the pull-over plan for the selected
        # departure, an email alert) answer the wrong question: live, "safest place to wait" at km 35
        # got the plan's "the fog starts right at the beginning".
        riding = bool(self.here) and self.here.get("km") is not None
        return [spec for name, (feature, spec) in SPECS.items()
                if (feature is None or routes.enabled(feature)) and not (riding and name in RIDE_HIDDEN)]

    @property
    def ran(self) -> bool:
        return bool(self.calls)

    def body(self, **extra) -> dict:
        t = self.trip
        return {"origin": t["origin"], "destination": t["destination"], "vehicle": t["vehicle"], "label": t["label"],
                "route": t.get("route", 0), **extra}

    def ride(self) -> here.Ride:
        """The trip forecast seen from the driver's position (built once per /ask)."""
        if self._ride is None:
            trip_route, result = self.ride_builder(self.body())
            self._ride = here.Ride(trip_route, result, self.here, self.now)
        return self._ride

    @property
    def moving(self) -> bool:
        return bool(self.here) and (self.here.get("speed_kmh") or 0) >= here.MOVING_KMH

    def _say(self, text):
        self.summaries.append(text)

    # ---- position-aware tools (kohra.here) ----
    def _t_fog_ahead(self, args):
        out = here.fog_ahead(self.ride())
        self._say(here.say_fog(out, self.lang == "hi"))
        return out

    def _t_nearby(self, args):
        kind = str(args.get("kind") or "rest")
        r = self.ride()
        out = here.nearby(r, kind, self.finder)
        if out["places"]:
            self.actions.append({"type": "places", "kind": kind, "places": out["places"]})
        if kind == "rest":  # waiting out fog: relative to the next fog stretch
            z = r.zone()
            out["zone"] = z and {"start_km": round(z["start_km"]), "end_km": round(z["end_km"]), "inside": r.inside(z)}
            self._say(here.say_wait(out, self.lang == "hi"))
        else:
            self._say(here.say_nearby(out, self.lang == "hi"))
        return out

    def _t_weather_here(self, args):
        r = self.ride()
        hourly, aq = self.weather_fetcher(r.result)
        out = here.weather(r, hourly, aq, self.trip["vehicle"])
        self._say(here.say_weather(out, self.lang == "hi", self.trip["vehicle"]))
        return out

    def _t_road_here(self, args):
        out = here.road_here(self.ride())
        self._say(here.say_road(out, self.lang == "hi"))
        return out

    def _t_can_stop_here(self, args):
        r = self.ride()
        road = here.road_here(r)
        cls = road.get("class") if road.get("known") else None
        places = here.nearby(r, "rest", self.finder) if cls != "local" else None
        out = here.can_stop(r, road, places)
        if out.get("next_safe_place"):
            p = next(x for x in places["places"] if x["name"] == out["next_safe_place"]["name"])
            self.actions.append({"type": "places", "kind": "rest", "places": [p]})
        self._say(here.say_stop(out, self.lang == "hi"))
        return out

    def _t_eta(self, args):
        out = here.eta(self.ride(), self.trip.get("label") or "")
        self._say(here.say_eta(out, self.lang == "hi"))
        return out

    def _t_emergency(self, args):
        out = here.emergency(self.ride(), self.finder)
        self.actions.append({"type": "emergency", "call": "112", "hospital": out["hospital"], "police": out["police"],
                             "position": out["position"]})
        self._say(here.say_emergency(out, self.lang == "hi"))
        if routes.enabled("safe-arrival"):
            try:
                shared = self.sharer(self.body(contact_id=self.trip.get("contact_id"), lang=self.lang))
                self.actions.append({"type": "share", "trip": shared})
                out["live_location_shared"] = True
            except Exception as e:  # the 112 button matters more than the link
                print(f"copilot: emergency share failed: {e!r}")
        return out

    def _t_compare_routes(self, args):
        out = self.comparer(self.body(depart_at=self.trip.get("depart")))
        self.actions.append({"type": "routes", "compare": out})
        from kohra import safest

        self._say(safest.say(out, self.lang == "hi"))
        return safest.for_model(out)

    def run(self, name: str, args: dict) -> dict:
        key = json.dumps([name, args], sort_keys=True, default=str)
        if key in self._done:  # the model asked the same thing twice (live: eta, eta): say it once
            return self._done[key]
        self.calls.append(name)
        fn = getattr(self, f"_t_{name}", None)
        if fn is None or name not in {s["toolSpec"]["name"] for s in self.specs()}:
            out = {"error": f"unknown tool {name}"}
        else:
            try:
                out = fn(args if isinstance(args, dict) else {})
            except ValueError as e:
                out = {"error": str(e)}
            except Exception as e:  # a failed tool is reported to the model, never raised
                print(f"copilot: tool {name} failed: {e!r}")
                out = {"error": "that did not work right now"}
        self.results.append(out)
        self._done[key] = out
        return out

    def summary(self) -> str:
        if self.summaries and self.moving:  # heard while driving: at most 2 sentences
            return _first(" ".join(self.summaries), 2)
        return " ".join(self.summaries) or (
            "माफ़ कीजिए, यह अभी नहीं हो पाया।" if self.lang == "hi" else "Sorry, I could not do that right now.")

    def known(self) -> str:
        """All numbers the answer may use: tool results (incl. their HH:MM and percentages)."""
        return json.dumps(self.results, ensure_ascii=False)

    # replan(depart_time)
    def _t_replan(self, args):
        at = next_time(args.get("depart_time", ""), self.now)
        if at - self.now > timedelta(hours=DEPART_WINDOW_H):
            raise ValueError(f"pick a time within the next {DEPART_WINDOW_H} hours")
        r = self.forecaster(self.body(depart_at=at.strftime("%Y-%m-%dT%H:%M")))
        p, best = r["planned"], r["best"]
        hi = self.lang == "hi"
        out = {
            "depart": _hhmm(p["time"]), "depart_date": p["time"][:10],
            "dense_fog_risk": _pct(p["risk"]), "fog_warning": bool(p["alert"]),
            "dense_fog_near_km": round(p["worst_km"]) if p["alert"] else None,
            "visibility_under_50m_near_km": None if p.get("stop_km") is None else round(p["stop_km"]),
            "safe_kmh": p.get("safe_kmh"), "safe_kmh_near_km": None if p.get("safe_km") is None else round(p["safe_km"]),
            "lowest_risk_departure": _hhmm(best["time"]), "lowest_risk": _pct(best["risk"]),
            "advice": r["advice_hi"] if hi else r["advice"],
        }
        self.actions.append({"type": "replan", "depart_at": p["time"]})
        self.summaries.append(_first(out["advice"], 2))
        return out

    # find_safe_stop()
    def _t_find_safe_stop(self, args):
        plan = self.planner(self.body(depart_at=self.trip.get("depart")))
        hi = self.lang == "hi"
        self.actions.append({"type": "stops", "plan": plan})
        if not plan["fog"]:
            self.summaries.append("इस समय निकलने पर रास्ते में घना कोहरा नहीं दिख रहा।" if hi
                                  else "No dense fog on this trip at the selected time, so no need to stop.")
            return {"dense_fog": False, "depart": _hhmm(plan["depart"])}
        s0 = plan["stops"][0] if plan["stops"] else None
        clear = _hhmm(plan["clear"])
        out = {
            "dense_fog": True, "depart": _hhmm(plan["depart"]),
            "fog_from_km": plan["fog"]["from_km"], "fog_to_km": plan["fog"]["to_km"], "reach_fog_at": _hhmm(plan["fog"]["arrive"]),
            "fog_should_clear_by": clear, "clears_within_forecast": plan["clears_in_forecast"],
            "wait_where_you_are": plan["wait_at_start"],
            "stops": [{"name": s["name"], "type": s["kind"], "km": round(s["km"]), "reach_at": _hhmm(s["arrive"])} for s in plan["stops"]],
        }
        if plan["wait_at_start"]:
            self.summaries.append((f"कोहरा शुरू में ही है: जहाँ हैं वहीं रुकें, यह {clear} बजे तक छँटना चाहिए।" if hi
                                   else f"The fog starts right at the beginning: wait where you are, it should clear by {clear}.")
                                  if clear else ("कोहरा शुरू में ही है और देर तक रह सकता है।" if hi else "The fog starts at the beginning and may last a long time."))
        elif s0:
            when = (f", कोहरा {clear} बजे तक छँटना चाहिए" if hi else f", fog should clear by {clear}") if clear else ""
            self.summaries.append(f"किमी {round(s0['km'])} के पास {s0['name']} पर रुकें{when}।" if hi
                                  else f"Stop at {s0['name']} near km {round(s0['km'])}{when}.")
        else:
            self.summaries.append(f"किमी {plan['fog']['from_km']} से पहले रुकने की कोई जगह नहीं मिली।" if hi
                                  else f"I found no fuel station, dhaba or toll plaza before km {plan['fog']['from_km']}.")
        return out

    # share_trip()
    def _t_share_trip(self, args):
        out = self.sharer(self.body(contact_id=self.trip.get("contact_id"), lang=self.lang))
        hi = self.lang == "hi"
        self.actions.append({"type": "share", "trip": out})
        said = {
            "sent": ("लिंक स्क्रीन पर है और आपके परिवार को ईमेल कर दिया गया है।", "The trip link is on your screen and was emailed to your family contact."),
            "unconfirmed": ("लिंक स्क्रीन पर है। ईमेल नहीं गया: आपके परिवार ने अभी पुष्टि नहीं की है।", "The trip link is on your screen. No email went out: your family contact has not confirmed yet."),
        }.get(out.get("email"), ("लिंक स्क्रीन पर है, इसे परिवार को भेजें।", "The trip link is on your screen: send it to your family."))
        self.summaries.append(said[0] if hi else said[1])
        return {"link_on_screen": True, "family_emailed": out.get("email") == "sent", "email_status": out.get("email")}

    # set_alert(time)
    def _t_set_alert(self, args):
        at = next_time(args.get("time", ""), self.now).strftime("%H:%M")
        hi = self.lang == "hi"
        if not self.trip.get("email"):
            self.summaries.append("अलर्ट के लिए पहले नीचे अलर्ट बॉक्स में अपना ईमेल लिखें।" if hi
                                  else "To set an alert, first type your email under 'Get a warning by email', below the map.")
            return {"error": "no email: ask the driver to type their email under 'Get a warning by email', then ask again"}
        out = self.subscriber(self.body(email=self.trip["email"], depart_time=at, lang=self.lang))
        confirmed = bool(out.get("confirmed"))
        self.actions.append({"type": "alert", "time": at, "confirmed": confirmed})
        if confirmed:
            self.summaries.append(f"{at} बजे निकलने के लिए कोहरे का अलर्ट जुड़ गया। आपका ईमेल पहले से पुष्टि किया हुआ है।" if hi
                                  else f"Fog alert added for leaving at {at}. Your email is already confirmed.")
        else:
            self.summaries.append(f"{at} बजे निकलने के लिए कोहरे का अलर्ट लग गया। शुरू करने के लिए AWS का ईमेल खोलकर पुष्टि करें।" if hi
                                  else f"Fog alert set for leaving at {at}. Confirm the AWS email in your inbox to start it.")
        return {"alert_set_for": at, "next_step": "the driver must open the AWS Notifications email in their inbox and click Confirm subscription", **({"local_test": True} if out.get("local") else {})}


def _first(text: str, n: int) -> str:
    return " ".join(re.split(r"(?<=[.!?।])\s+", text.strip())[:n])


# ---------- the real tool backends (swapped out in tests) ----------
def _ride_build(body):
    """(route, forecast from the current hour) for the trip: both come from the caches /forecast fills."""
    import handlers
    from kohra import service

    trip = handlers._trip(body)
    hour = service.now_ist().strftime("%Y-%m-%dT%H")
    key = (trip.get("route_id"), hour)
    hit = _RIDES.get(key)
    if hit is None:
        # scoring a route takes seconds: a warm Lambda keeps this hour's forecast per route
        if len(_RIDES) > 20:
            _RIDES.clear()
        hit = _RIDES[key] = service.route_forecast(trip=trip, cache=handlers._cache())
    return trip, hit


_RIDES: dict = {}


def _weather(result):
    """(hourly weather, hourly air quality) for the forecast's points, from the shared caches."""
    from kohra import rider_guard, service

    coords = [(p["lat"], p["lon"]) for p in result["points"]]
    import handlers

    hourly = service.fetch_hourly(coords, handlers._cache())
    try:
        aq = rider_guard.air_quality(coords, rider_guard._cache("AQ"))
    except Exception as e:  # air quality is a bonus
        print(f"copilot: air quality failed: {e!r}")
        aq = None
    return hourly, aq


def _compare(body):
    from kohra import safest

    return safest.compare_trip(body)


def _forecast(body):
    import handlers
    from kohra import service

    return service.route_forecast(trip=handlers._trip(body), depart_at=body["depart_at"], cache=handlers._cache())


def _plan(body):
    from kohra import pullover

    return pullover.plan_for_trip(body)


def _share(body):
    import handlers
    from kohra import safe_arrival
    from kohra.routes import Request

    path = handlers._trip(body)["path"]
    req = Request("POST", "/trip", {"contact_id": body.get("contact_id"), "label": body.get("label"), "path": path, "lang": body.get("lang")})
    status, out = safe_arrival.start_trip(req)
    return out


def _subscribe(body):
    import handlers

    if not handlers.TOPIC_ARN:  # dev server: no SNS
        print(f"[copilot] local alert for {body['depart_time']} (not subscribed: no SNS here)")
        return {"local": True}
    return handlers.subscribe(body)


# ---------- the check ----------
_PCT = re.compile(r"(\d+(?:\.\d+)?)\s*(?:%|प्रतिशत|percent)", re.I)


def invented(answer: str, known: str) -> str | None:
    """The first percentage or clock time in the answer that is not in `known`, else None."""
    k_pct = {float(x) for x in _PCT.findall(known)}
    for x in _PCT.findall(answer):
        if float(x) not in k_pct:
            return f"{x}%"
    k_time = {(int(h), int(m)) for h, m in HHMM_RE.findall(known)}
    for h, m in HHMM_RE.findall(answer):
        if (int(h), int(m)) not in k_time:
            return f"{h}:{m}"
    return None


def converse(client, model_id: str, system: str, text: str, toolbox: Toolbox, check, budget_s: float = BUDGET_S) -> str:
    """Bedrock Converse with tools. `check(answer, extra_known)` raises if the answer is unusable.

    Before any tool runs, a failure raises (the next client answers). After a tool has run,
    its side effects are real, so a failure returns the rule summary of the tool results instead.
    """
    deadline = time.monotonic() + budget_s
    messages = [{"role": "user", "content": [{"text": text}]}]
    config = {"tools": toolbox.specs()}
    rounds = 0
    while True:
        if deadline - time.monotonic() < MIN_LEFT_S:
            if toolbox.ran:
                return toolbox.summary()
            raise TimeoutError("copilot budget used up")
        try:
            r = client.converse(modelId=model_id, system=[{"text": system}], messages=messages, toolConfig=config,
                                inferenceConfig={"maxTokens": 300, "temperature": 0.2})
        except Exception:
            if toolbox.ran:
                return toolbox.summary()
            raise
        msg = r["output"]["message"]
        uses = [b["toolUse"] for b in msg.get("content", []) if "toolUse" in b]
        if r.get("stopReason") == "tool_use" and uses:
            if rounds >= MAX_ROUNDS:
                return toolbox.summary()
            rounds += 1
            messages.append(msg)
            results = []
            for u in uses[:4]:
                out = toolbox.run(u.get("name", ""), u.get("input") or {})
                results.append({"toolResult": {"toolUseId": u["toolUseId"], "content": [{"json": out}],
                                               **({"status": "error"} if "error" in out else {})}})
            messages.append({"role": "user", "content": results})
            # After a here-tool the reply is always the app's sentence (below), so a second model call
            # would only add 1-2 s. A tool error goes back to the model, so it can retry or explain.
            here_only = all(SPECS.get(u.get("name"), (None,))[0] in (here.FEATURE, "safest-route") for u in uses[:4])
            if here_only and not any(r["toolResult"].get("status") == "error" for r in results):
                return toolbox.summary()
            continue
        if toolbox.ran:
            # The model chose the action; the words come from the tool results by fixed rules.
            # Live, Nova once told a driver with no fog ahead to "wait it out, it should clear by 23:00":
            # every number was real, the meaning was not.
            return toolbox.summary()
        answer = " ".join(b["text"].strip() for b in msg.get("content", []) if isinstance(b.get("text"), str) and b["text"].strip())
        return check(answer, toolbox.known())


@routes.route("GET", "/copilot", feature=FEATURE)
def info(req):
    """What the co-pilot can do here: its tools (after feature flags) and limits."""
    from kohra import ask_kohra

    return {"tools": [spec["toolSpec"]["name"] for feature, spec in SPECS.values() if feature is None or routes.enabled(feature)],
            "model": ask_kohra.MODEL_ID, "max_rounds": MAX_ROUNDS, "budget_s": BUDGET_S}
