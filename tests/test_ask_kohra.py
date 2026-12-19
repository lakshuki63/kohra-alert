"""Ask Kohra: /ask (Bedrock with rule fallback) and /speak (Polly), all AWS calls mocked."""
import base64
import io
import json

import pytest
from kohra import ask_kohra

import handlers

CTX = {
    "advice": "Fog warning: 62% chance of dense fog near km 80 if you leave now. Safe speed 30 km/h. Leaving Tue 10:00 drops it to 12%.",
    "distance_km": 250, "km": 40, "speed_kmh": 0, "vehicle": "car",
    "best_time": "2026-12-19T10:00", "best_risk": 0.12,
    "fog_ahead": {"start_km": 75, "end_km": 95, "safe_kmh": 30, "stop": False, "visibility": "50-200 m", "inside": False},
}


def call(path, body):
    ev = {"requestContext": {"http": {"method": "POST"}}, "rawPath": path, "body": json.dumps(body)}
    r = handlers.api_handler(ev)
    return r["statusCode"], json.loads(r["body"])


class FakeBedrock:
    def __init__(self, reply=None, error=None):
        self.reply, self.error, self.calls = reply, error, []

    def converse(self, **kw):
        self.calls.append(kw)
        if self.error:
            raise self.error
        return {"output": {"message": {"role": "assistant", "content": self.reply}}}


@pytest.fixture(autouse=True)
def no_llm_key(monkeypatch):
    monkeypatch.delenv("LLM_API_KEY", raising=False)


@pytest.fixture
def fake(monkeypatch):
    def install(**kw):
        f = FakeBedrock(**kw)
        monkeypatch.setattr(ask_kohra, "bedrock", ask_kohra.BedrockClient("test-model", client=f))
        return f
    return install


def test_bedrock_answer_uses_text_blocks_only(fake):
    f = fake(reply=[{"reasoningContent": {"reasoningText": {"text": "thinking..."}}},
                    {"text": "Fog 35 km ahead, slow to 30 km/h. Check IMD for official warnings."}])
    code, out = call("/ask", {"text": "Is there fog ahead?", "lang": "en", "context": CTX})
    assert code == 200
    assert out == {"answer": "Fog 35 km ahead, slow to 30 km/h. Check IMD for official warnings.", "source": "bedrock", "lang": "en"}
    kw = f.calls[0]
    assert kw["modelId"] == "test-model"
    assert kw["messages"][0]["content"][0]["text"] == "Is there fog ahead?"
    assert '"safe_kmh": 30' in kw["system"][0]["text"] and "English" in kw["system"][0]["text"]


def test_bedrock_hindi_prompt(fake):
    f = fake(reply=[{"text": "आगे कोहरा है।"}])
    _, out = call("/ask", {"text": "आगे कोहरा है?", "lang": "hi", "context": CTX})
    assert out == {"answer": "आगे कोहरा है।", "source": "bedrock", "lang": "hi"}
    assert "Hindi" in f.calls[0]["system"][0]["text"]


@pytest.mark.parametrize("error", [RuntimeError("Operation not allowed"), TimeoutError("slow")])
def test_any_bedrock_error_falls_back_to_rules(fake, error):
    fake(error=error)
    _, out = call("/ask", {"text": "what speed should I drive?", "lang": "en", "context": CTX})
    assert out["source"] == "rules"
    assert "30 km/h" in out["answer"] and "IMD" in out["answer"]


def test_empty_model_text_falls_back(fake):
    fake(reply=[{"reasoningContent": {"reasoningText": {"text": "hmm"}}}])
    assert call("/ask", {"text": "fog?", "context": CTX})[1]["source"] == "rules"


def test_bad_input_is_400(fake):
    fake(reply=[{"text": "x"}])
    assert call("/ask", {"text": ""})[0] == 400
    assert call("/ask", {"text": "x" * 301})[0] == 400


def test_context_is_whitelisted():
    ctx = ask_kohra.clean_context({**CTX, "secret": "x", "km": "not a number", "vehicle": "rocket",
                                   "advice": "<script>" + "a" * 900})
    assert "secret" not in ctx and "km" not in ctx and "vehicle" not in ctx
    assert "<" not in ctx["advice"] and len(ctx["advice"]) == 600
    assert ask_kohra.clean_context("junk") == {}
    assert "fog_ahead" not in ask_kohra.clean_context({"fog_ahead": {"safe_kmh": 30}})


# ---------- RuleClient ----------
R = ask_kohra.RuleClient()


@pytest.mark.parametrize("lang,q,want", [
    ("en", "How fast can I go?", "Slow to 30 km/h in the fog 35 km ahead"),
    ("hi", "कितनी रफ़्तार से चलूँ?", "35 किमी आगे कोहरे में 30 किमी/घंटा"),
    ("en", "Any fog ahead?", "Fog 35 km ahead. Visibility 50-200 m. Safe speed there is 30 km/h."),
    ("hi", "आगे कोहरा है क्या?", "35 किमी आगे कोहरा है। दृश्यता 50-200 m। सुरक्षित रफ़्तार 30"),
    ("en", "When should I leave?", "2026-12-19 10:00 (12%)"),
    ("hi", "कब निकलूँ?", "2026-12-19 10:00 बजे"),
    ("en", "Tell me about my trip", "Fog warning: 62% chance"),
])
def test_rules_pick_the_right_number(lang, q, want):
    assert want in R.answer(q, lang, CTX)


def test_rules_inside_fog_and_stop():
    inside = {**CTX, "km": 80, "fog_ahead": {**CTX["fog_ahead"], "inside": True}}
    assert "Safe speed in this fog is 30 km/h" in R.answer("speed?", "en", inside)
    assert "about 15 more km" in R.answer("fog?", "en", inside)
    stop = {**inside, "fog_ahead": {**inside["fog_ahead"], "stop": True}}
    assert "Stop somewhere safe" in R.answer("speed?", "en", stop)
    assert "रुकें" in R.answer("रफ़्तार?", "hi", stop)


def test_rules_without_context_or_fog():
    assert "Plan your trip" in R.answer("speed?", "en", {})
    assert "यात्रा प्लान" in R.answer("रफ़्तार?", "hi", {})
    clear = {k: v for k, v in CTX.items() if k != "fog_ahead"}
    assert "No fog is forecast" in R.answer("fog ahead?", "en", clear)
    assert "Safe speed right now is 50" in R.answer("speed?", "en", {**clear, "safe_kmh_now": 50})


# ---------- /speak ----------
class FakePolly:
    def __init__(self, error=None):
        self.error, self.calls = error, []

    def synthesize_speech(self, **kw):
        self.calls.append(kw)
        if self.error:
            raise self.error
        return {"AudioStream": io.BytesIO(b"ID3mp3"), "ContentType": "audio/mpeg"}


def test_speak_uses_kajal_neural(monkeypatch):
    p = FakePolly()
    monkeypatch.setattr(ask_kohra, "_polly", p)
    code, out = call("/speak", {"text": "नमस्ते", "lang": "hi"})
    assert code == 200 and base64.b64decode(out["audio"]) == b"ID3mp3" and out["content_type"] == "audio/mpeg"
    assert p.calls[0] == {"Text": "नमस्ते", "VoiceId": "Kajal", "Engine": "neural", "OutputFormat": "mp3", "LanguageCode": "hi-IN"}
    call("/speak", {"text": "hello"})
    assert p.calls[1]["LanguageCode"] == "en-IN"


def test_speak_errors(monkeypatch):
    monkeypatch.setattr(ask_kohra, "_polly", FakePolly(error=RuntimeError("denied")))
    assert call("/speak", {"text": "hi"}) == (502, {"error": "speech unavailable", "code": "speech"})
    assert call("/speak", {"text": ""})[0] == 400
    assert call("/speak", {"text": "x" * 601})[0] == 400


def test_feature_is_listed_and_switchable(monkeypatch):
    ev = {"requestContext": {"http": {"method": "GET"}}, "rawPath": "/features"}
    assert "ask-kohra" in json.loads(handlers.api_handler(ev)["body"])["features"]
    monkeypatch.setenv("FEATURES", "hill-mode")
    assert call("/ask", {"text": "fog?"})[0] == 404


# ---------- OpenAI-compatible LLM (Qwen on Groq) ----------
@pytest.fixture
def llm(monkeypatch, fake):
    fake(error=RuntimeError("ThrottlingException"))  # Bedrock first; here it always fails
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    for name in ("KOHRA_LLM_URL", "KOHRA_LLM_MODEL"):
        monkeypatch.delenv(name, raising=False)
    calls = []

    def install(content=None, error=None):
        def urlopen(req, timeout):
            calls.append((req, timeout))
            if error:
                raise error
            return io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())
        monkeypatch.setattr(ask_kohra.urllib.request, "urlopen", urlopen)
        return calls
    return install


def test_llm_answer_and_request(llm):
    calls = llm("<think>hmm</think>\nSlow to 30 km/h in the fog 35 km ahead.")
    _, out = call("/ask", {"text": "what speed?", "lang": "en", "context": CTX})
    assert out == {"answer": "Slow to 30 km/h in the fog 35 km ahead.", "source": "llm", "lang": "en"}
    req, timeout = calls[0]
    body = json.loads(req.data)
    assert req.full_url == "https://api.groq.com/openai/v1/chat/completions" and timeout == 8
    assert req.get_header("Authorization") == "Bearer test-key"
    assert body["model"] == "qwen/qwen3.8-27b" and body["max_tokens"] == 200
    assert '"safe_kmh": 30' in body["messages"][0]["content"] and '"fog_starts_in_km": 35' in body["messages"][0]["content"]
    assert body["messages"][1] == {"role": "user", "content": "what speed?"}


@pytest.mark.parametrize("kwargs", [
    {"error": TimeoutError("slow")},
    {"content": ""},
    {"content": None},
    {"content": "<think>cut off before the answer"},
    {"content": "Drive at 45 km/h."},
    {"content": "४५ किमी/घंटा पर चलें।"},
])
def test_llm_problem_falls_back_to_rules(llm, kwargs):
    llm(**kwargs)
    _, out = call("/ask", {"text": "what speed?", "lang": "en", "context": CTX})
    assert out["source"] == "rules" and "30 km/h" in out["answer"] and "IMD" in out["answer"]


def test_speed_check_accepts_context_speeds_and_distances():
    assert not ask_kohra.invented_speed("आगे ३० किमी/घंटा रखें, कोहरा 35 किमी आगे है।", CTX)
    assert not ask_kohra.invented_speed("Fog starts in 35 km.", CTX)
    assert ask_kohra.invented_speed("Keep to 30 kmph, then 60 km/h.", CTX)


def test_no_key_and_bedrock_fails_uses_rules(fake):
    fake(error=RuntimeError("AccessDeniedException"))
    assert call("/ask", {"text": "fog?", "context": CTX})[1]["source"] == "rules"


def test_bedrock_wins_over_groq(llm, fake):
    calls = llm("from groq")
    f = fake(reply=[{"text": "Fog ahead, keep to 30 km/h."}])
    out = call("/ask", {"text": "fog?", "context": CTX})[1]
    assert out["source"] == "bedrock" and out["answer"] == "Fog ahead, keep to 30 km/h."
    assert not calls and f.calls[0]["inferenceConfig"]["maxTokens"] == 200


@pytest.mark.parametrize("reply", [[], [{"text": "Drive at 45 km/h."}]])
def test_bad_bedrock_answer_moves_to_groq(llm, fake, reply):
    llm("Keep to 30 km/h.")
    fake(reply=reply)
    out = call("/ask", {"text": "speed?", "context": CTX})[1]
    assert out == {"answer": "Keep to 30 km/h.", "source": "llm", "lang": "en"}
