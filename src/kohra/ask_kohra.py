"""Ask Kohra: short spoken answers about the current trip.

POST /ask    {text, lang: "en"|"hi", context?: {...}}  ->  {answer, source: "bedrock"|"llm"|"rules", lang}
POST /speak  {text, lang}                               ->  {audio: base64 mp3, content_type}

The browser sends a small context (its forecast advice, where the rider is, the fog
ahead). Answers come only from that context, tried in this order:
  1. BedrockClient: Amazon Bedrock Converse (KOHRA_ASK_MODEL, Nova Lite); the Lambda role is the credential
  2. OpenAICompatClient: Qwen on Groq, when LLM_API_KEY is set
  3. RuleClient: fixed rules over the same numbers
An error, throttle, timeout, empty answer or a speed that is not in the context moves to
the next one, so the rider always gets an answer.
"""
from __future__ import annotations

import base64
import json
import os
import re
import urllib.request

from kohra import copilot, here, routes

MODEL_ID = os.environ.get("KOHRA_ASK_MODEL", "apac.amazon.nova-lite-v1:0")
LLM_URL = "https://api.groq.com/openai/v1"
LLM_MODEL = "qwen/qwen3.8-27b"
MAX_TEXT = 300
MAX_SPEAK = 600
IMD = {
    "en": "For official fog warnings, check IMD (mausam.imd.gov.in).",
    "hi": "आधिकारिक कोहरा चेतावनी के लिए IMD (mausam.imd.gov.in) देखें।",
}


# ---------- context ----------
def _num(v, low=-1e6, high=1e6):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return v if low <= v <= high else None


def _str(v, n=400):
    return re.sub(r"[\x00-\x1f<>]", " ", str(v))[:n] if v not in (None, "") else None


def clean_context(raw) -> dict:
    """Keep only the fields we use, with sane types. Anything else the client sends is dropped."""
    if not isinstance(raw, dict):
        return {}
    out = {
        "advice": _str(raw.get("advice"), 600),
        "distance_km": _num(raw.get("distance_km"), 0, 5000),
        "km": _num(raw.get("km"), 0, 5000),
        "speed_kmh": _num(raw.get("speed_kmh"), 0, 300),
        "vehicle": raw.get("vehicle") if raw.get("vehicle") in ("car", "bike", "truck") else None,
        "safe_kmh_now": _num(raw.get("safe_kmh_now"), 0, 200),
        "best_time": _str(raw.get("best_time"), 20),
        "best_risk": _num(raw.get("best_risk"), 0, 1),
    }
    fog = raw.get("fog_ahead")
    if isinstance(fog, dict):
        f = {
            "start_km": _num(fog.get("start_km"), 0, 5000),
            "end_km": _num(fog.get("end_km"), 0, 5000),
            "safe_kmh": _num(fog.get("safe_kmh"), 0, 200),
            "stop": bool(fog.get("stop")),
            "visibility": _str(fog.get("visibility"), 40),
            "inside": bool(fog.get("inside")),
        }
        if f["start_km"] is not None:
            out["fog_ahead"] = f
    return {k: v for k, v in out.items() if v is not None}


# ---------- model clients ----------
class ModelClient:
    """Answers a question from the trip context. Raise on any failure."""

    name = "base"

    def answer(self, text: str, lang: str, ctx: dict) -> str:
        raise NotImplementedError


class BedrockClient(ModelClient):
    """Amazon Bedrock Converse. Uses only the text blocks of the reply (no reasoning blocks)."""

    name = "bedrock"

    def configured(self) -> bool:
        return bool(self.model_id)

    def __init__(self, model_id: str | None = None, client=None):
        self.model_id = model_id or MODEL_ID
        self._client = client

    def client(self):
        if self._client is None:
            import boto3
            from botocore.config import Config

            # Short timeouts, no retries: Groq and the rules come next, and API Gateway gives up at 29 s.
            self._client = boto3.client("bedrock-runtime", config=Config(connect_timeout=3, read_timeout=8, retries={"total_max_attempts": 1}))
        return self._client

    def answer(self, text, lang, ctx, toolbox=None):
        if toolbox is not None:  # Kohra Co-pilot: the model may act through tools
            facts = {**ctx, "selected_departure": toolbox.trip.get("depart")}
            if ctx.get("best_risk") is not None:
                facts["best_risk_percent"] = f"{round(ctx['best_risk'] * 100)}%"
            return copilot.converse(self.client(), self.model_id, _llm_prompt(lang, facts) + copilot.PROMPT, text, toolbox,
                                    check=lambda out, known: _checked(out, ctx, known))
        r = self.client().converse(
            modelId=self.model_id,
            system=[{"text": _llm_prompt(lang, ctx)}],
            messages=[{"role": "user", "content": [{"text": text}]}],
            inferenceConfig={"maxTokens": 200, "temperature": 0.2},
        )
        blocks = r["output"]["message"]["content"]
        out = " ".join(b["text"].strip() for b in blocks if isinstance(b.get("text"), str) and b["text"].strip())
        return _checked(out, ctx)


# Numbers written next to a speed unit, in English or Hindi.
_SPEED = re.compile(r"(\d+(?:\.\d+)?)\s*(?:km\s*/\s*h|kmph|kph|kilomet(?:er|re)s? (?:per|an) hour|"
                    r"(?:किमी|कि\.मी\.|किलोमीटर)\s*(?:/|प्रति)\s*(?:घंट[ाे]|घण्ट[ाे]))", re.I)


def _speeds(text: str) -> set:
    # float() and \d both accept Devanagari digits
    return {float(n) for n in _SPEED.findall(text)}


def invented_speed(answer: str, ctx: dict, extra: str = "") -> bool:
    """True if the answer states a speed that is not in the trip context (or in `extra`: tool results as JSON)."""
    fog = ctx.get("fog_ahead") or {}
    known = {float(v) for v in (fog.get("safe_kmh"), ctx.get("safe_kmh_now"), ctx.get("speed_kmh")) if v is not None}
    known |= _speeds(ctx.get("advice") or "")
    known |= _speeds(extra) | {float(v) for v in re.findall(r'"\w*kmh\w*":\s*(\d+(?:\.\d+)?)', extra)}
    return any(all(abs(n - k) >= 1 for k in known) for n in _speeds(answer))


def _checked(out: str, ctx: dict, extra: str = "") -> str:
    """A model's reply, or an error so that the next client answers."""
    # drops reasoning (Nova writes <thinking>), including a block cut off by the token limit
    out = re.sub(r"<(think|thinking|reasoning)>.*?(?:</\1>|\Z)", "", out, flags=re.S).strip()
    if not out:
        raise RuntimeError("model returned no text")
    if invented_speed(out, ctx, extra):
        raise RuntimeError("model stated a speed that is not in the trip context")
    if re.search(r"\bthe (driver|rider|user)\b|ड्राइवर (अभी|इस समय)", out, re.I):
        raise RuntimeError("model spoke about the driver in the third person")
    return dedupe(out)


def dedupe(text: str) -> str:
    """Drops a sentence the model already said (live, Nova repeated itself)."""
    seen, out = set(), []
    for s in re.split(r"(?<=[.!?।])\s+", text.strip()):
        k = re.sub(r"\W+", " ", s.lower()).strip()
        if k and k not in seen:
            seen.add(k)
            out.append(s)
    return " ".join(out)


def _whole(facts: dict) -> dict:
    """Whole km and km/h, so the model doesn't read "314.75" or "75.0" aloud. best_risk is 0-1."""
    out = {}
    for k, v in facts.items():
        if isinstance(v, dict):
            v = _whole(v)
        elif isinstance(v, float) and k != "best_risk":
            v = round(v)
        out[k] = v
    return out


def _llm_prompt(lang: str, ctx: dict) -> str:
    language = "Hindi (Devanagari script)" if lang == "hi" else "English"
    facts = _whole(ctx)
    fog = ctx.get("fog_ahead")
    if fog and not fog.get("inside"):
        facts["fog_starts_in_km"] = _ahead(ctx, fog)
    return (
        "You are Kohra Alert, a fog safety assistant for drivers on North Indian highways. "
        "Talk to the driver directly as 'you' (Hindi: आप); never say 'the driver' or 'the rider'. "
        "Never repeat a sentence or a fact. "
        "Answer only from the trip facts below, which the app sent. "
        "Use its safe speed (safe_kmh, safe_kmh_now) and fog numbers exactly, written with digits. "
        "Never invent, estimate or round a speed. fog_ahead.safe_kmh applies inside that fog; "
        "if fog_ahead.stop is true, tell the driver to stop somewhere safe and give no speed. "
        "If the facts don't answer the question, say so and suggest planning the trip in the app. "
        "Politely refuse anything unrelated to this trip, fog or road safety. "
        "You cannot see official warnings: never say that there is or is not one. "
        "Only if asked about official warnings, say you cannot check them here and point to IMD, "
        "writing the address exactly as mausam.imd.gov.in in Latin letters. "
        f"Reply in {language}, the language of the user's question if it is Hindi or English, "
        "in 1-2 short sentences for reading aloud, no lists, no markdown.\n\n"
        f"Trip facts (JSON): {json.dumps(facts, ensure_ascii=False)}"
    )


class OpenAICompatClient(ModelClient):
    """Any OpenAI-compatible /chat/completions API (Qwen on Groq by default)."""

    name = "llm"
    timeout = 8

    def configured(self) -> bool:
        return bool(os.environ.get("LLM_API_KEY"))

    def answer(self, text, lang, ctx):
        url = (os.environ.get("KOHRA_LLM_URL") or LLM_URL).rstrip("/") + "/chat/completions"
        body = {
            "model": os.environ.get("KOHRA_LLM_MODEL") or LLM_MODEL,
            "messages": [{"role": "system", "content": _llm_prompt(lang, ctx)}, {"role": "user", "content": text}],
            "max_tokens": 200,
            "temperature": 0.2,
        }
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={
            "Authorization": f"Bearer {os.environ['LLM_API_KEY']}",
            "Content-Type": "application/json",
            "User-Agent": "kohra-alert/1.0",  # the default urllib agent is often blocked
        })
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            out = json.load(r)["choices"][0]["message"]["content"] or ""
        return _checked(out, ctx)


_INTENTS = [
    ("speed", r"speed|fast|slow|km/?h|रफ़्?ता?र|रफ्तार|स्पीड|गति|तेज़?"),
    ("leave", r"leave|when|depart|start|go now|wait|कब|निकल|रुक|इंतज़?ार"),
    ("fog", r"fog|ahead|visib|mist|कोहर|धुंध|दृश्यता|आगे"),
]


def _intent(text: str) -> str:
    t = text.lower()
    for name, pat in _INTENTS:
        if re.search(pat, t):
            return name
    return "advice"


class RuleClient(ModelClient):
    """No model: picks the right number from the context. Works offline from Bedrock."""

    name = "rules"

    def answer(self, text, lang, ctx):
        hi = lang == "hi"
        if not ctx:
            return ("पहले ऐप में अपनी यात्रा प्लान करें, फिर मैं आपके रास्ते के बारे में बता पाऊँगा।" if hi
                    else "Plan your trip in the app first, then I can tell you about your route.")
        intent = _intent(text)
        fog = ctx.get("fog_ahead")
        if intent == "speed":
            if fog and fog.get("inside"):
                if fog.get("stop"):
                    return ("आप घने कोहरे में हैं। किसी सुरक्षित जगह रुकें और कोहरा छँटने दें।" if hi
                            else "You are in very dense fog. Stop somewhere safe and let it clear.")
                if fog.get("safe_kmh"):
                    v = int(fog["safe_kmh"])
                    return (f"इस कोहरे में सुरक्षित रफ़्तार {v} किमी/घंटा है।" if hi
                            else f"Safe speed in this fog is {v} km/h.")
            if ctx.get("safe_kmh_now"):
                v = int(ctx["safe_kmh_now"])
                return f"अभी सुरक्षित रफ़्तार {v} किमी/घंटा है।" if hi else f"Safe speed right now is {v} km/h."
            if fog and fog.get("safe_kmh"):
                v, k = int(fog["safe_kmh"]), _ahead(ctx, fog)
                return (f"अभी सड़क की सीमा में चलें। {k} किमी आगे कोहरे में {v} किमी/घंटा तक धीमे हो जाएँ।" if hi
                        else f"Keep to the road limit for now. Slow to {v} km/h in the fog {k} km ahead.")
            return "अभी आगे कोहरा नहीं है, सड़क की गति सीमा में चलें।" if hi else "No fog ahead now, keep to the road's speed limit."
        if intent == "fog":
            if not fog:
                return "आपके रास्ते पर आगे कोहरे का अनुमान नहीं है।" if hi else "No fog is forecast ahead on your route."
            if fog.get("inside"):
                left = max(0, round(fog.get("end_km", 0) - ctx.get("km", fog["start_km"])))
                return (f"आप अभी कोहरे में हैं, लगभग {left} किमी और रहेगा।" if hi
                        else f"You are in fog now, for about {left} more km.")
            vis = f" दृश्यता {fog['visibility']}।" if hi and fog.get("visibility") else (f" Visibility {fog['visibility']}." if fog.get("visibility") else "")
            k = _ahead(ctx, fog)
            if fog.get("stop"):
                return (f"{k} किमी आगे बहुत घना कोहरा है।{vis} वहाँ पहुँचने से पहले रुकने पर विचार करें।" if hi
                        else f"Very dense fog {k} km ahead.{vis} Consider stopping before you reach it.")
            v = f" सुरक्षित रफ़्तार {int(fog['safe_kmh'])} किमी/घंटा।" if hi and fog.get("safe_kmh") else (
                f" Safe speed there is {int(fog['safe_kmh'])} km/h." if fog.get("safe_kmh") else "")
            return f"{k} किमी आगे कोहरा है।{vis}{v}" if hi else f"Fog {k} km ahead.{vis}{v}"
        if intent == "leave" and ctx.get("best_time"):
            when = ctx["best_time"].replace("T", " ")[:16]
            risk = f" ({ctx['best_risk']:.0%})" if ctx.get("best_risk") is not None else ""
            return (f"सबसे कम जोखिम {when} बजे निकलने पर है{risk}।" if hi
                    else f"The lowest-risk time to leave is {when}{risk}.")
        if ctx.get("advice"):
            return _sentences(ctx["advice"], 2)
        return "मेरे पास इसका जवाब नहीं है। ऐप में यात्रा प्लान करें।" if hi else "I don't have that. Plan the trip in the app."


def _ahead(ctx, fog) -> int:
    return max(0, round(fog["start_km"] - ctx.get("km", 0)))


def _sentences(text: str, n: int) -> str:
    parts = re.split(r"(?<=[.!?।])\s+", text.strip())
    return " ".join(parts[:n])


def with_imd(answer: str, lang: str) -> str:
    return answer if "IMD" in answer else f"{answer.rstrip()} {IMD[lang]}"


# Swappable in tests.
llm: ModelClient = OpenAICompatClient()
bedrock: ModelClient = BedrockClient()
rules: ModelClient = RuleClient()


def _lang(body) -> str:
    return "hi" if body.get("lang") == "hi" else "en"


@routes.route("POST", "/ask", feature="ask-kohra")
def ask(req):
    body = req.body
    text = str(body.get("text") or "").strip()
    if not 1 <= len(text) <= MAX_TEXT:
        raise ValueError(f"text must be 1-{MAX_TEXT} characters")
    lang = _lang(body)
    if re.search(r"[\u0900-\u097F]", text):  # asked in Devanagari: answer in Hindi whatever the page language
        lang = "hi"
    raw = body.get("context")
    ctx = clean_context(raw)
    trip = copilot.clean_trip(raw.get("trip")) if isinstance(raw, dict) and routes.enabled(copilot.FEATURE) else None
    pos = here.clean_here(raw.get("here")) if isinstance(raw, dict) else None
    toolbox = copilot.Toolbox(trip, lang, here_pos=pos) if trip else None
    # A question the here-tools clearly answer gets its tool even without a model. Stopping and
    # emergencies never wait for a model: the stop rule is fixed, and 112 must come first.
    matched = here.intent(text) if toolbox is not None and routes.enabled(here.FEATURE) else None
    if matched and matched[0] not in {sp["toolSpec"]["name"] for sp in toolbox.specs()}:
        matched = None
    answer, source = None, "rules"
    riding = bool(pos) and pos.get("km") is not None
    # while riding, "where can I wait out the fog" is answered from your km by rule (the Plan tab keeps the
    # pull-over plan for the chosen departure, which the model picks there)
    if matched and (matched[0] in ("can_stop_here", "emergency") or (riding and matched == ("nearby", {"kind": "rest"}))):
        toolbox.run(*matched)
        answer = toolbox.summary()
    for model in (bedrock, llm):
        if answer is not None or not model.configured():
            continue
        try:
            if model is bedrock and toolbox is not None:
                answer, source = model.answer(text, lang, ctx, toolbox=toolbox), model.name
                if matched and not toolbox.ran:
                    # the model answered in words where a tool had the facts (live: "nearest petrol pump" refused)
                    toolbox.run(*matched)
                    answer, source = toolbox.summary(), "rules"
            else:
                if matched:
                    break  # the tool below answers from real data, not a model without tools
                answer, source = model.answer(text, lang, ctx), model.name
            break
        except Exception as e:  # any model problem: try the next one
            print(f"ask-kohra: {model.name} failed: {e!r}")
            if toolbox is not None and toolbox.ran:
                answer, source = toolbox.summary(), "rules"
                break
    if answer is None and matched:
        toolbox.run(*matched)
        answer = toolbox.summary()
    if answer is None:
        # the models add the IMD pointer themselves, when asked about official warnings
        answer = with_imd(rules.answer(text, lang, ctx), lang)
    out = {"answer": answer, "source": source, "lang": lang}
    if toolbox is not None and toolbox.ran:
        out["tools"], out["actions"], out["worded_by"] = toolbox.calls, toolbox.actions, "rules"
    return out


# ---------- speech ----------
_polly = None


def _polly_client():
    global _polly
    if _polly is None:
        import boto3

        _polly = boto3.client("polly")
    return _polly


@routes.route("POST", "/speak", feature="ask-kohra")
def speak(req):
    text = str(req.body.get("text") or "").strip()
    if not 1 <= len(text) <= MAX_SPEAK:
        raise ValueError(f"text must be 1-{MAX_SPEAK} characters")
    lang = _lang(req.body)
    try:
        r = _polly_client().synthesize_speech(
            Text=text, VoiceId="Kajal", Engine="neural", OutputFormat="mp3",
            LanguageCode="hi-IN" if lang == "hi" else "en-IN",
        )
        audio = r["AudioStream"].read()
    except Exception as e:  # the browser falls back to its own voice
        print(f"ask-kohra: polly failed: {e!r}")
        return 502, {"error": "speech unavailable", "code": "speech"}
    return {"audio": base64.b64encode(audio).decode(), "content_type": "audio/mpeg"}
