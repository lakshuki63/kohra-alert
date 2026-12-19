"""Kohra Co-pilot: Bedrock tool use in /ask, with Bedrock and every tool backend mocked."""
import json
from datetime import datetime

import pytest
from kohra import ask_kohra, copilot

import handlers

NOW = datetime(2026, 12, 19, 22, 0)
TRIP = {"origin": [28.47, 77.5], "destination": [27.18, 78.01], "vehicle": "car", "label": "Greater Noida → Agra",
        "depart": "2026-12-20T04:00", "contact_id": "c" * 20, "email": "me@example.com"}
CTX = {"advice": "Fog warning: 62% chance of dense fog near km 30 if you leave at Sun 04:00. Safe speed 30 km/h.",
       "best_time": "2026-12-20T13:00", "best_risk": 0.05, "vehicle": "car", "trip": TRIP}

FORECAST = {
    "planned": {"time": "2026-12-20T09:00", "risk": 0.12, "alert": False, "worst_km": 30, "stop_km": None, "safe_kmh": None, "safe_km": None},
    "best": {"time": "2026-12-20T13:00", "risk": 0.05},
    "advice": "Low dense-fog risk if you leave at Sun 09:00: 12% at worst. Drive safe.",
    "advice_hi": "रविवार 09:00 बजे निकलने पर घने कोहरे का ख़तरा कम है: ज़्यादा से ज़्यादा 12%। ध्यान से चलाएँ।",
}
PLAN = {"depart": "2026-12-20T04:00", "fog": {"from_km": 25, "to_km": 34, "band": 1, "arrive": "2026-12-20T04:17"},
        "clear": "2026-12-20T08:00", "clears_in_forecast": True, "forecast_end": "2026-12-20T19:00", "wait_at_start": False,
        "stops": [{"name": "Indian Oil", "kind": "fuel", "lat": 28.3, "lon": 77.6, "km": 17, "distance_m": 300,
                   "arrive": "2026-12-20T04:12", "wait_min": 228}], "stops_error": False}


def tool_use(name, args, uid="t1"):
    return {"stopReason": "tool_use", "output": {"message": {"role": "assistant", "content": [
        {"text": "<thinking>I should call a tool.</thinking>"}, {"toolUse": {"toolUseId": uid, "name": name, "input": args}}]}}}


def text(t):
    return {"stopReason": "end_turn", "output": {"message": {"role": "assistant", "content": [{"text": t}]}}}


class Script:
    """A fake bedrock-runtime client that plays back replies in order."""

    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    def converse(self, **kw):
        self.calls.append(json.loads(json.dumps(kw, default=str)))
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


@pytest.fixture
def backends(monkeypatch):
    seen = {}

    def forecaster(body):
        seen["forecast"] = body
        return FORECAST

    def planner(body):
        seen["plan"] = body
        return PLAN

    def sharer(body):
        seen["share"] = body
        return {"trip_id": "x" * 22, "key": "k" * 32, "url": "https://kohra-alert.amplify.app/track.html#x", "emailed": True, "email": "sent"}

    def subscriber(body):
        seen["subscribe"] = body
        return {"sub_id": "abc"}

    real = copilot.Toolbox.__init__

    def init(self, trip, lang, **kw):
        real(self, trip, lang, now=NOW, forecaster=forecaster, planner=planner, sharer=sharer, subscriber=subscriber)

    monkeypatch.setattr(copilot.Toolbox, "__init__", init)
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("FEATURES", raising=False)
    return seen


def use(monkeypatch, *replies):
    s = Script(*replies)
    monkeypatch.setattr(ask_kohra, "bedrock", ask_kohra.BedrockClient("test-model", client=s))
    return s


def ask(text_, ctx=CTX, lang="en"):
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/ask",
          "body": json.dumps({"text": text_, "lang": lang, "context": ctx})}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


def test_replan_runs_forecast_and_returns_action(monkeypatch, backends):
    s = use(monkeypatch, tool_use("replan", {"depart_time": "09:00"}),
            text("<thinking>12% at 09:00.</thinking>If you leave at 09:00 the dense-fog risk is 12%. The lowest risk is at 13:00, 5%."))
    status, out = ask("What if I leave at 9?")
    # the model chose the tool and its time; the words are the app's own sentence
    assert status == 200 and out["source"] == "bedrock" and out["worded_by"] == "rules"
    assert out["answer"] == "Low dense-fog risk if you leave at Sun 09:00: 12% at worst. Drive safe."
    assert out["tools"] == ["replan"] and out["actions"] == [{"type": "replan", "depart_at": "2026-12-20T09:00"}]
    assert backends["forecast"]["depart_at"] == "2026-12-20T09:00" and backends["forecast"]["origin"] == TRIP["origin"]
    # tools offered on every call, tool result sent back with the same id
    assert [t["toolSpec"]["name"] for t in s.calls[0]["toolConfig"]["tools"]] [:4] == ["replan", "find_safe_stop", "share_trip", "set_alert"]
    result = s.calls[1]["messages"][2]["content"][0]["toolResult"]
    assert result["toolUseId"] == "t1" and result["content"][0]["json"]["dense_fog_risk"] == "12%"


def test_model_text_after_a_tool_is_never_used(monkeypatch, backends):
    use(monkeypatch, tool_use("replan", {"depart_time": "09:00"}), text("Leaving at 09:00 is perfectly safe, 0% risk."))
    _, out = ask("What if I leave at 9?")
    assert out["actions"][0]["type"] == "replan" and "0%" not in out["answer"]
    assert out["answer"].startswith("Low dense-fog risk if you leave at Sun 09:00: 12% at worst.")


def test_no_fog_stop_answer_cannot_invent_a_wait():
    # seen live: every number real, the meaning wrong
    no_fog = {**PLAN, "fog": None, "clear": None, "stops": []}
    box = copilot.Toolbox(copilot.clean_trip(TRIP), "en", now=NOW, planner=lambda body: no_fog)
    s = Script(tool_use("find_safe_stop", {}), text("You can wait out the fog at a safe place. The fog should clear by 23:00."))
    answer = copilot.converse(s, "m", "sys", "Where can I wait out the fog?", box, check=lambda a, k: a)
    assert answer == "No dense fog on this trip at the selected time, so no need to stop."


def test_invented_speed_after_tool_falls_back(monkeypatch, backends):
    use(monkeypatch, tool_use("find_safe_stop", {}), text("Stop at Indian Oil near km 17 and then drive at 60 km/h."))
    _, out = ask("Where can I wait out the fog?")
    assert out["answer"] == "Stop at Indian Oil near km 17, fog should clear by 08:00."


def test_find_safe_stop_action_and_answer(monkeypatch, backends):
    use(monkeypatch, tool_use("find_safe_stop", {}), text("Stop at Indian Oil near km 17. The fog should clear by 08:00."))
    _, out = ask("Where should I stop?")
    assert out["source"] == "bedrock" and out["actions"] == [{"type": "stops", "plan": PLAN}]
    assert out["answer"] == "Stop at Indian Oil near km 17, fog should clear by 08:00."
    assert backends["plan"]["depart_at"] == "2026-12-20T04:00"


def test_share_trip_uses_contact_and_hides_link_from_model(monkeypatch, backends):
    s = use(monkeypatch, tool_use("share_trip", {}), text("Your trip link is on the screen and your family was emailed."))
    _, out = ask("Share my trip with family")
    assert backends["share"]["contact_id"] == "c" * 20
    assert out["actions"][0]["type"] == "share" and out["actions"][0]["trip"]["url"].startswith("https://")
    sent = json.dumps(s.calls[1]["messages"][2])
    assert "https://" not in sent and '"family_emailed": true' in sent


def test_set_alert_subscribes_with_trip_email(monkeypatch, backends):
    use(monkeypatch, tool_use("set_alert", {"time": "05:30"}), text("Alert set for 05:30. Confirm the AWS email to start it."))
    _, out = ask("Alert me at 5:30")
    assert backends["subscribe"]["email"] == "me@example.com" and backends["subscribe"]["depart_time"] == "05:30"
    assert out["actions"] == [{"type": "alert", "time": "05:30", "confirmed": False}]
    assert out["answer"] == "Fog alert set for leaving at 05:30. Confirm the AWS email in your inbox to start it."


def test_set_alert_without_email_asks_for_it(monkeypatch, backends):
    use(monkeypatch, tool_use("set_alert", {"time": "05:30"}), text("Please type your email in the Alerts box first."))
    ctx = {**CTX, "trip": {k: v for k, v in TRIP.items() if k != "email"}}
    _, out = ask("Alert me at 5:30", ctx)
    assert "subscribe" not in backends and out["actions"] == []


def test_at_most_two_tool_rounds(monkeypatch, backends):
    s = use(monkeypatch, tool_use("replan", {"depart_time": "09:00"}, "a"), tool_use("replan", {"depart_time": "10:00"}, "b"),
            tool_use("replan", {"depart_time": "11:00"}, "c"))
    _, out = ask("Try 9, 10 and 11")
    assert len(s.calls) == 3 and out["tools"] == ["replan", "replan"] and out["worded_by"] == "rules"


def test_budget_exhausted_after_tool_returns_summary(monkeypatch, backends):
    use(monkeypatch, tool_use("replan", {"depart_time": "09:00"}), text("never asked"))
    clock = iter([0.0, 0.5, 7.5])
    monkeypatch.setattr(copilot.time, "monotonic", lambda: next(clock))
    _, out = ask("What if I leave at 9?")
    assert out["worded_by"] == "rules" and out["actions"][0]["type"] == "replan"


def test_bedrock_error_before_tools_falls_to_rules_without_actions(monkeypatch, backends):
    use(monkeypatch, RuntimeError("throttled"))
    _, out = ask("How fast in the fog?")
    assert out["source"] == "rules" and "actions" not in out and "speed limit" in out["answer"]


def test_error_after_tool_keeps_side_effect_answer(monkeypatch, backends):
    use(monkeypatch, tool_use("share_trip", {}), RuntimeError("timeout"))
    _, out = ask("Share my trip")
    assert "emailed" in out["answer"] and out["actions"][0]["type"] == "share"


def test_hindi_summary(monkeypatch, backends):
    use(monkeypatch, tool_use("find_safe_stop", {}), RuntimeError("timeout"))
    _, out = ask("कहाँ रुकूँ?", lang="hi")
    assert out["answer"] == "किमी 17 के पास Indian Oil पर रुकें, कोहरा 08:00 बजे तक छँटना चाहिए।"


def test_no_trip_no_tools(monkeypatch, backends):
    s = use(monkeypatch, text("Safe speed in the fog is 30 km/h."))
    ctx = {k: v for k, v in CTX.items() if k != "trip"}
    _, out = ask("How fast?", ctx)
    assert out["source"] == "bedrock" and "toolConfig" not in s.calls[0] and "actions" not in out


def test_feature_flag_off_no_tools(monkeypatch, backends):
    monkeypatch.setenv("FEATURES", "ask-kohra,pull-over,safe-arrival")
    s = use(monkeypatch, text("Safe speed in the fog is 30 km/h."))
    _, out = ask("How fast?")
    assert "toolConfig" not in s.calls[0]


def test_tools_follow_their_features(monkeypatch, backends):
    monkeypatch.setenv("FEATURES", "ask-kohra,copilot")
    s = use(monkeypatch, text("ok"))
    ask("hello")
    assert [t["toolSpec"]["name"] for t in s.calls[0]["toolConfig"]["tools"]] == ["replan", "set_alert"]


def test_groq_never_gets_tools(monkeypatch, backends):
    use(monkeypatch, RuntimeError("down"))
    monkeypatch.setenv("LLM_API_KEY", "test")
    sent = {}

    class R:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps({"choices": [{"message": {"content": "Keep to 30 km/h in the fog."}}]}).encode()

    def urlopen(req, timeout):
        sent.update(json.loads(req.data))
        return R()

    monkeypatch.setattr(ask_kohra.urllib.request, "urlopen", urlopen)
    _, out = ask("How fast?")
    assert out["source"] == "llm" and "tools" not in sent and "actions" not in out


@pytest.mark.parametrize("raw,ok", [
    (TRIP, True),
    ({**TRIP, "origin": [51.5, -0.1]}, False),           # outside India
    ({**TRIP, "destination": "Agra"}, False),
    ({**TRIP, "vehicle": "rocket"}, True),               # falls back to car
])
def test_clean_trip(raw, ok):
    out = copilot.clean_trip(raw)
    assert (out is not None) == ok
    if ok:
        assert out["vehicle"] in ("car", "bike", "truck")


def test_clean_trip_drops_bad_email_and_contact():
    out = copilot.clean_trip({**TRIP, "email": "not-an-email", "contact_id": "x"})
    assert "email" not in out and "contact_id" not in out


def test_next_time():
    assert copilot.next_time("09:00", NOW) == datetime(2026, 12, 20, 9, 0)
    assert copilot.next_time("21:30", NOW) == datetime(2026, 12, 19, 21, 30)  # within the hour just gone: today
    assert copilot.next_time("leave at 6:15", NOW) == datetime(2026, 12, 20, 6, 15)
    with pytest.raises(ValueError):
        copilot.next_time("25:00", NOW)


def test_replan_beyond_window_is_a_tool_error(backends):
    tb = copilot.Toolbox(copilot.clean_trip(TRIP), "en")
    assert "error" in tb.run("replan", {"depart_time": "21:00"})  # 23 h ahead


def test_invented():
    known = '{"risk": "12%", "depart": "09:00"}'
    assert copilot.invented("12% at 09:00", known) is None
    assert copilot.invented("12% at 9:00", known) is None
    assert copilot.invented("0% at 09:00", known) == "0%"
    assert copilot.invented("12% at 10:00", known) == "10:00"


def test_copilot_info_route(monkeypatch):
    monkeypatch.delenv("FEATURES", raising=False)
    r = handlers.api_handler({"requestContext": {"http": {"method": "GET"}}, "rawPath": "/copilot"})
    out = json.loads(r["body"])
    assert out["tools"][:4] == ["replan", "find_safe_stop", "share_trip", "set_alert"] and out["max_rounds"] == 2
