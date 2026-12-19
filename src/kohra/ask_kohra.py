"""Ask Kohra: short spoken answers about the current trip.

POST /ask    {text, lang: "en"|"hi", context?: {...}}  ->  {answer, source: "bedrock"|"rules", lang}
POST /speak  {text, lang}                               ->  {audio: base64 mp3, content_type}

The browser sends a small context (its forecast advice, where the rider is, the fog
ahead). Answers come only from that context. BedrockClient asks a model on Amazon
Bedrock; if Bedrock fails for any reason, RuleClient answers from the same numbers, so
the rider always gets an answer. Every answer points to IMD for official warnings.
"""
from __future__ import annotations

import base64
import json
import os
import re

from kohra import routes

MODEL_ID = os.environ.get("KOHRA_ASK_MODEL", "openai.gpt-oss-120b-1:0")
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


def _system_prompt(lang: str, ctx: dict) -> str:
    language = "Hindi (Devanagari script)" if lang == "hi" else "English"
    return (
        "You are Kohra Alert, a fog safety assistant for drivers on North Indian highways. "
        "Answer ONLY from the trip facts below. If the facts don't answer the question, say you don't know "
        "and suggest planning the trip in the app. Never invent numbers. "
        f"Reply in {language}, in 2-3 short sentences suitable for reading aloud, no lists, no markdown. "
        "Always end by telling the driver to check IMD for official fog warnings.\n\n"
        f"Trip facts (JSON): {json.dumps(ctx, ensure_ascii=False)}"
    )


class BedrockClient(ModelClient):
    """Amazon Bedrock Converse. Uses only the text blocks of the reply (no reasoning blocks)."""

    name = "bedrock"

    def __init__(self, model_id: str | None = None, client=None):
        self.model_id = model_id or MODEL_ID
        self._client = client

    def client(self):
        if self._client is None:
            import boto3
            from botocore.config import Config

            # Short timeouts: API Gateway gives up at 29 s and the rule answer is a fine fallback.
            self._client = boto3.client("bedrock-runtime", config=Config(connect_timeout=3, read_timeout=12, retries={"max_attempts": 1}))
        return self._client

    def answer(self, text, lang, ctx):
        r = self.client().converse(
            modelId=self.model_id,
            system=[{"text": _system_prompt(lang, ctx)}],
            messages=[{"role": "user", "content": [{"text": text}]}],
            inferenceConfig={"maxTokens": 600},  # output cap; no temperature: newer Claude models reject non-default sampling
        )
        blocks = r["output"]["message"]["content"]
        out = " ".join(b["text"].strip() for b in blocks if isinstance(b.get("text"), str) and b["text"].strip())
        out = re.sub(r"<reasoning>.*?</reasoning>", "", out, flags=re.S).strip()
        if not out:
            raise RuntimeError("model returned no text")
        return out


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
    ctx = clean_context(body.get("context"))
    try:
        answer, source = bedrock.answer(text, lang, ctx), "bedrock"
    except Exception as e:  # any Bedrock problem: answer from the numbers instead
        print(f"ask-kohra: bedrock failed, using rules: {e!r}")
        answer, source = rules.answer(text, lang, ctx), "rules"
    return {"answer": with_imd(answer, lang), "source": source, "lang": lang}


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
