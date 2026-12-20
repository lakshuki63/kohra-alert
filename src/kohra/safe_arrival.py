"""Safe Arrival: share a live trip with family, and email them if a check-in goes unanswered.

Routes (feature "safe-arrival"):
  POST /safe/contact            {email, name?, lang?}           -> {contact_id, confirmed}
  GET  /safe/contact/{cid}                                       -> {confirmed}
  POST /trip                    {contact_id?, label?, path?, dest?, lang?} -> {trip_id, key, url, emailed, email}
                                email: "sent" | "unconfirmed" | "none" | "unknown" (why no email went out)
  POST /trip/{tid}/pos          {key, lat, lon, eta?, fog?, speed?} -> {ok}
  POST /trip/{tid}/end          {key}                            -> {ok, expires}
  GET  /trip/{tid}                                               -> what the track page shows
  POST /safe/alert              {contact_id, lat, lon, reason, trip_id?, key?, lang?} -> {sent}

The family contact is an SNS email subscription with a filter policy on contact_id, so they
confirm it themselves (no mail to anyone who did not click "Confirm"). Trip ids are 128-bit
random; only the phone that created the trip holds the write key (stored hashed). Items carry
`expires` (DynamoDB TTL); reads also check it, because TTL deletion can lag by hours.

Locally (no SAFE_TABLE / SAFE_TOPIC_ARN) an in-memory store stands in for DynamoDB, contacts are
confirmed at once and emails are printed, so the whole flow runs on the dev server.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time

from kohra import geo, routes

FEATURE = "safe-arrival"
TRIP_LIVE_S = 12 * 3600       # an abandoned trip (phone died, never ended) disappears after this
TRIP_AFTER_END_S = 2 * 3600   # the link works this long after the ride ends
CONTACT_TTL_S = 365 * 86400
ALERT_GAP_S = 5 * 60          # at most one check-in email per contact per 5 minutes
TRAIL_MAX = 120               # last positions kept for the track page (an hour at 30 s)
PATH_MAX = 300                # route points stored for the map
ID_RE = re.compile(r"[A-Za-z0-9_-]{16,40}\Z")
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
SOS_GAP_S = 60                # Emergency button: at most one email a minute (a double tap sends one)
REASONS = ("impact", "still_fog", "sos")  # sos: the rider pressed Emergency


# ---------- storage ----------
class MemoryStore:
    def __init__(self):
        self.items, self.lock = {}, threading.Lock()

    def get(self, pk):
        with self.lock:
            item = self.items.get(pk)
            return json.loads(json.dumps(item)) if item else None

    def put(self, item):
        with self.lock:
            self.items[item["pk"]] = json.loads(json.dumps(item))

    def claim(self, pk, field, now, gap):
        """Set item[field] = now unless it was set less than gap seconds ago. True if set."""
        with self.lock:
            item = self.items.get(pk)
            if item is None or now - item.get(field, 0) < gap:
                return False
            item[field] = now
            return True


class DynamoStore:
    """Items are {"pk", ...}; nested values are kept as one JSON string attribute "doc"."""

    def __init__(self, name):
        import boto3

        self.table = boto3.resource("dynamodb").Table(name)

    def get(self, pk):
        item = self.table.get_item(Key={"pk": pk}).get("Item")
        if not item:
            return None
        out = json.loads(item["doc"])
        out["last_alert"] = int(item.get("last_alert", 0))
        return out

    def put(self, item):
        self.table.put_item(Item={"pk": item["pk"], "doc": json.dumps(item), "expires": int(item["expires"]),
                                  "last_alert": int(item.get("last_alert", 0))})

    def claim(self, pk, field, now, gap):
        from botocore.exceptions import ClientError

        try:
            self.table.update_item(
                Key={"pk": pk}, UpdateExpression="SET #f = :now",
                ConditionExpression="attribute_exists(pk) AND (attribute_not_exists(#f) OR #f < :cut)",
                ExpressionAttributeNames={"#f": field}, ExpressionAttributeValues={":now": now, ":cut": now - gap},
            )
            return True
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise


_store = None
_sns = None
_lock = threading.Lock()


def store():
    global _store
    with _lock:
        if _store is None:
            name = os.environ.get("SAFE_TABLE", "")
            _store = DynamoStore(name) if name else MemoryStore()
    return _store


def _topic():
    return os.environ.get("SAFE_TOPIC_ARN", "")


def _sns_client():
    global _sns
    if _sns is None:
        import boto3

        _sns = boto3.client("sns")
    return _sns


def _now():
    return int(time.time())


# ---------- input ----------
def _id(v, name):
    v = str(v or "")
    if not ID_RE.fullmatch(v):
        raise ValueError(f"{name} is not valid")
    return v


def _clean(v, n):
    return re.sub(r"[\x00-\x1f<>]", "", str(v or ""))[:n].strip()


def _lang(body):
    return "hi" if body.get("lang") == "hi" else "en"


def _num(body, key, low, high, required=False):
    v = body.get(key)
    if v in (None, ""):
        if required:
            raise ValueError(f"{key} is required")
        return None
    try:
        v = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{key} must be a number")
    if v != v or not low <= v <= high:
        raise ValueError(f"{key} must be {low}-{high}")
    return v


def _latlon(body):
    lat, lon = _num(body, "lat", -90, 90, True), _num(body, "lon", -180, 180, True)
    if not geo.in_india(lat, lon):
        raise ValueError("position must be inside India")
    return round(lat, 5), round(lon, 5)


def _hash(key):
    return hashlib.sha256(str(key).encode()).hexdigest()


def _site():
    return os.environ.get("SITE_URL", "https://kohra-alert.amplify.app").rstrip("/")


def track_url(trip_id):
    return f"{_site()}/track.html?t={trip_id}"


def map_links(lat, lon):
    return (f"https://www.google.com/maps?q={lat},{lon}",
            f"https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=16/{lat}/{lon}")


# ---------- contacts ----------
def _contact(cid):
    item = store().get(f"CONTACT#{cid}")
    if not item or item["expires"] < _now():
        raise ValueError("unknown contact: add the family email again")
    return item


def _confirmed(item) -> bool:
    if not _topic():
        return True  # local: no SNS, nothing to confirm
    arn = item.get("sub_arn") or ""
    if not arn.startswith("arn:"):
        return False
    from botocore.exceptions import ClientError

    try:
        attrs = _sns_client().get_subscription_attributes(SubscriptionArn=arn)["Attributes"]
    except ClientError as e:
        print(f"safe-arrival: could not read subscription: {e!r}")
        return False  # unsubscribed or deleted
    return attrs.get("PendingConfirmation") == "false"


MAX_CONTACT_IDS = 20  # contact ids kept in one address's filter policy


def _subscribe(email, cid):
    """The SNS subscription ARN for this address, set to receive messages for cid.

    SNS keeps one subscription per address per topic and refuses a second Subscribe with another
    filter policy ("already exists"): then cid is added to that subscription's filter if it is
    confirmed. One still waiting for its Confirm click cannot be changed: ValueError (a 400 that
    says so, never a 500)."""
    try:
        return _sns_client().subscribe(
            TopicArn=_topic(), Protocol="email", Endpoint=email, ReturnSubscriptionArn=True,
            Attributes={"FilterPolicy": json.dumps({"contact_id": [cid]})},
        )["SubscriptionArn"]
    except Exception as e:
        if "already exists" not in str(e):
            raise
    arn, kwargs = None, {}
    while True:
        page = _sns_client().list_subscriptions_by_topic(TopicArn=_topic(), **kwargs)
        arn = next((x["SubscriptionArn"] for x in page["Subscriptions"] if x["Endpoint"].lower() == email.lower()), None)
        if arn is not None or not page.get("NextToken"):
            break
        kwargs = {"NextToken": page["NextToken"]}
    if not arn or not arn.startswith("arn:"):
        raise ValueError("this email is still waiting for its Confirm click: open the Kohra Alert email "
                         "(from AWS Notifications, check spam) and tap Confirm subscription")
    attrs = _sns_client().get_subscription_attributes(SubscriptionArn=arn)["Attributes"]
    ids = json.loads(attrs.get("FilterPolicy") or "{}").get("contact_id", [])
    ids = ([i for i in ids if i != cid] + [cid])[-MAX_CONTACT_IDS:]
    _sns_client().set_subscription_attributes(SubscriptionArn=arn, AttributeName="FilterPolicy",
                                              AttributeValue=json.dumps({"contact_id": ids}))
    return arn


@routes.route("POST", "/safe/contact", feature=FEATURE)
def add_contact(req):
    email = str(req.body.get("email") or "").strip()
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        raise ValueError("valid email required")
    # The same address again (another device, a cleared browser, SOS re-adding it): the same
    # contact id, so SNS sees the same filter and re-sends the Confirm email if still pending.
    ekey = f"EMAIL#{_hash(email.lower())}"
    known = store().get(ekey)
    cid = known["cid"] if known and known.get("expires", 0) > _now() and store().get(f"CONTACT#{known['cid']}") else secrets.token_urlsafe(16)
    arn = ""
    if _topic():
        arn = _subscribe(email, cid)
    else:
        print(f"[safe-arrival] local: {email} would get an SNS confirmation email")
    item = {"pk": f"CONTACT#{cid}", "email_hint": _hint(email), "sub_arn": arn, "name": _clean(req.body.get("name"), 40),
            "lang": _lang(req.body), "created": _now(), "expires": _now() + CONTACT_TTL_S}
    store().put(item)
    store().put({"pk": ekey, "cid": cid, "expires": _now() + CONTACT_TTL_S})
    return {"contact_id": cid, "email_hint": _hint(email), "confirmed": _confirmed(item)}


def _hint(email):
    user, _, domain = email.partition("@")
    return f"{user[:2]}…@{domain}"


@routes.route("GET", "/safe/contact/{cid}", feature=FEATURE)
def contact_status(req):
    item = _contact(_id(req.params["cid"], "contact_id"))
    return {"confirmed": _confirmed(item), "email_hint": item.get("email_hint", "")}


def _email(cid, subject, message):
    if not _topic():
        print(f"[safe-arrival] local email to contact {cid}: {subject}\n{message}")
        return
    _sns_client().publish(
        TopicArn=_topic(), Subject=subject.encode("ascii", "ignore").decode()[:100], Message=message,
        MessageAttributes={"contact_id": {"DataType": "String", "StringValue": cid}},
    )


# ---------- trips ----------
def _path(v):
    if not isinstance(v, list):
        return []
    pts = []
    for p in v:
        try:
            lat, lon = round(float(p[0]), 5), round(float(p[1]), 5)
        except (TypeError, ValueError, IndexError, KeyError):
            continue
        if geo.in_india(lat, lon):
            pts.append([lat, lon])
    if len(pts) > PATH_MAX:
        step = len(pts) / PATH_MAX
        pts = [pts[int(i * step)] for i in range(PATH_MAX)] + [pts[-1]]
    return pts


def _trip(tid):
    item = store().get(f"TRIP#{tid}")
    if not item or item["expires"] < _now():
        return None
    return item


def _writable(req):
    tid = _id(req.params["tid"], "trip_id")
    item = _trip(tid)
    if not item:
        return None, None
    if not hmac.compare_digest(item["key_hash"], _hash(req.body.get("key") or "")):
        raise PermissionError
    return tid, item


def _forbidden(fn):
    def wrapped(req):
        try:
            return fn(req)
        except PermissionError:
            return 403, {"error": "not your trip"}
    wrapped.__name__ = fn.__name__
    return wrapped


@routes.route("POST", "/trip", feature=FEATURE)
def start_trip(req):
    b = req.body
    cid = _id(b["contact_id"], "contact_id") if b.get("contact_id") else None
    contact, email = None, "none"  # why an email was or was not sent, shown to the rider
    if cid:
        try:
            contact = _contact(cid)
        except ValueError:
            cid, email = None, "unknown"  # contact expired or removed: the link still works
    tid, key = secrets.token_urlsafe(16), secrets.token_urlsafe(24)
    now = _now()
    item = {
        "pk": f"TRIP#{tid}", "key_hash": _hash(key), "contact_id": cid, "label": _clean(b.get("label"), 80),
        "name": _clean(b.get("name"), 40) or (contact or {}).get("name", ""), "path": _path(b.get("path")),
        "started": now, "updated": None, "ended": None, "pos": None, "trail": [], "expires": now + TRIP_LIVE_S,
    }
    store().put(item)
    url = track_url(tid)
    if contact and not _confirmed(contact):
        email = "unconfirmed"
    elif contact:
        who = item["name"] or ("कोई अपना" if contact["lang"] == "hi" else "Your family member")
        en = f"{who} started a ride{': ' + item['label'] if item['label'] else ''} and shared it with you.\n\nFollow it live: {url}\n\nThe link stops working 2 hours after the ride ends.\n\nKohra Alert"
        hi = f"{who} ने सफ़र शुरू किया{': ' + item['label'] if item['label'] else ''} और आपके साथ साझा किया।\n\nलाइव देखें: {url}\n\nसफ़र ख़त्म होने के 2 घंटे बाद यह लिंक बंद हो जाएगा।\n\nकोहरा अलर्ट"
        _email(cid, "Kohra Alert: live trip shared with you", hi + "\n\n---\n\n" + en if contact["lang"] == "hi" else en + "\n\n---\n\n" + hi)
        email = "sent"
    return 201, {"trip_id": tid, "key": key, "url": url, "emailed": email == "sent", "email": email}


@routes.route("POST", "/trip/{tid}/pos", feature=FEATURE)
@_forbidden
def trip_pos(req):
    tid, item = _writable(req)
    if not item:
        return 404, {"error": "trip expired"}
    if item["ended"]:
        return 409, {"error": "trip already ended"}
    b, now = req.body, _now()
    lat, lon = _latlon(b)
    eta = _num(b, "eta", 1.5e9, 4.1e9)  # epoch seconds
    speed = _num(b, "speed", 0, 300)
    fog = b.get("fog") if b.get("fog") in ("clear", "ahead", "inside") else None
    band = _clean(b.get("band"), 20) or None
    item["pos"] = {"lat": lat, "lon": lon, "at": now, "speed": None if speed is None else round(speed),
                   "eta": None if eta is None else int(eta), "fog": fog, "band": band,
                   "km_left": _num(b, "km_left", 0, 5000)}
    item["trail"] = (item["trail"] + [[lat, lon]])[-TRAIL_MAX:]
    item["updated"] = now
    item["expires"] = now + TRIP_LIVE_S
    store().put(item)
    return {"ok": True}


@routes.route("POST", "/trip/{tid}/end", feature=FEATURE)
@_forbidden
def trip_end(req):
    tid, item = _writable(req)
    if not item:
        return 404, {"error": "trip expired"}
    if not item["ended"]:
        item["ended"] = _now()
        item["arrived"] = bool(req.body.get("arrived"))
        item["expires"] = item["ended"] + TRIP_AFTER_END_S
        store().put(item)
    return {"ok": True, "expires": item["expires"]}


@routes.route("GET", "/trip/{tid}", feature=FEATURE)
def trip_view(req):
    item = _trip(_id(req.params["tid"], "trip_id"))
    if not item:
        return 404, {"error": "This link has expired or does not exist."}
    return {k: item.get(k) for k in ("label", "name", "path", "started", "updated", "ended", "arrived", "pos", "trail", "expires")} | {"now": _now()}


# ---------- check-in alert ----------
def alert_message(name, lat, lon, reason, lang, url=None, when=None):
    g, o = map_links(lat, lon)
    who_en, who_hi = name or "Your family member", name or "आपके परिवार का सदस्य"
    if reason == "sos":
        return sos_message(name, lat, lon, lang, url, when)
    why_en = {"impact": "the phone felt a hard impact", "still_fog": "they have been stopped for over 10 minutes inside dense fog"}[reason]
    why_hi = {"impact": "फ़ोन ने ज़ोरदार झटका महसूस किया", "still_fog": "वे घने कोहरे में 10 मिनट से ज़्यादा से रुके हुए हैं"}[reason]
    track_en = f"\nLive trip: {url}" if url else ""
    track_hi = f"\nलाइव सफ़र: {url}" if url else ""
    en = (f"{who_en} did not answer a safety check-in from Kohra Alert: {why_en}.\n\n"
          f"Last known position{f' ({when})' if when else ''}:\nGoogle Maps: {g}\nOpenStreetMap: {o}{track_en}\n\n"
          "Please call them now. If you cannot reach them and think they need help, call 112 (India emergency).\n"
          "This is an automatic message. It may be a false alarm, for example a dropped phone.\n\nKohra Alert")
    hi = (f"{who_hi} ने कोहरा अलर्ट के सुरक्षा सवाल का जवाब नहीं दिया: {why_hi}।\n\n"
          f"आख़िरी जगह{f' ({when})' if when else ''}:\nGoogle Maps: {g}\nOpenStreetMap: {o}{track_hi}\n\n"
          "कृपया उन्हें अभी फ़ोन करें। बात न हो पाए और लगे कि मदद चाहिए, तो 112 (आपातकालीन नंबर) पर कॉल करें।\n"
          "यह अपने-आप भेजा गया संदेश है। यह ग़लत चेतावनी भी हो सकती है, जैसे फ़ोन गिर जाना।\n\nकोहरा अलर्ट")
    return (hi + "\n\n---\n\n" + en) if lang == "hi" else (en + "\n\n---\n\n" + hi)


def sos_message(name, lat, lon, lang, url=None, when=None):
    g, o = map_links(lat, lon)
    who_en, who_hi = name or "Your family member", name or "आपके परिवार का सदस्य"
    at_en = f"Their position{f' ({when})' if when else ''}:\nGoogle Maps: {g}\nOpenStreetMap: {o}" + (f"\nLive trip: {url}" if url else "")
    at_hi = f"उनकी जगह{f' ({when})' if when else ''}:\nGoogle Maps: {g}\nOpenStreetMap: {o}" + (f"\nलाइव सफ़र: {url}" if url else "")
    en = (f"{who_en} pressed the Emergency button in Kohra Alert and may need help.\n\n{at_en}\n\n"
          "Please call them now. If you cannot reach them, call 112 (India emergency).\n\nKohra Alert")
    hi = (f"{who_hi} ने कोहरा अलर्ट में इमरजेंसी बटन दबाया है, उन्हें मदद चाहिए हो सकती है।\n\n{at_hi}\n\n"
          "कृपया उन्हें अभी फ़ोन करें। बात न हो पाए तो 112 (आपातकालीन नंबर) पर कॉल करें।\n\nकोहरा अलर्ट")
    return (hi + "\n\n---\n\n" + en) if lang == "hi" else (en + "\n\n---\n\n" + hi)


@routes.route("POST", "/safe/alert", feature=FEATURE)
def send_alert(req):
    b = req.body
    cid = _id(b.get("contact_id"), "contact_id")
    contact = _contact(cid)
    reason = b.get("reason")
    if reason not in REASONS:
        raise ValueError(f"reason must be one of {', '.join(REASONS)}")
    lat, lon = _latlon(b)
    url = None
    if b.get("trip_id"):
        tid = _id(b["trip_id"], "trip_id")
        trip = _trip(tid)
        if trip and hmac.compare_digest(trip["key_hash"], _hash(b.get("key") or "")):
            url = track_url(tid)
    if not _confirmed(contact):
        return 409, {"error": "family email not confirmed yet", "code": "unconfirmed"}
    # an Emergency press goes out within a minute of the last one; automatic check-ins every 5
    field, gap = ("last_sos", SOS_GAP_S) if reason == "sos" else ("last_alert", ALERT_GAP_S)
    if not store().claim(f"CONTACT#{cid}", field, _now(), gap):
        return 429, {"error": "already alerted a few minutes ago", "code": "recent"}
    when = time.strftime("%H:%M IST", time.gmtime(_now() + 19800))
    name = _clean(b.get("name"), 40) or contact.get("name", "")
    subject = (f"EMERGENCY: {name or 'rider'} pressed the Kohra Alert emergency button" if reason == "sos"
               else f"Kohra Alert: {name or 'rider'} did not answer a safety check-in")
    _email(cid, subject, alert_message(name, lat, lon, reason, contact.get("lang", _lang(b)), url, when))
    return {"sent": True}
