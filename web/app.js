"use strict";

const API = (window.KOHRA_API || "").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);
const TONE_COLORS = { green: "#1f7a4d", yellow: "#d9a400", red: "#b3261e" };
// Route colour by expected visibility band: under 50 m, 50-200 m, 200-500 m; lighter fog keeps the route colour.
const BAND_COLORS = ["#c4231b", "#e0661b", "#d9a400"];
const ROUTE_COLOR = "#2a5d8f";
// OpenStreetMap tiles, greyed in CSS (.leaflet-tile-pane) so the fog colours carry the map.
const TILES = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_CREDIT = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const pct = (p) => `${Math.round(p * 100)}%`;
const f2 = (v) => v.toFixed(2);
const fmt = (iso) =>
  new Date(iso).toLocaleString(locale(), { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDay = (d) => new Date(`${d}T00:00`).toLocaleDateString(locale(), { day: "numeric", month: "short" });
const bandName = (i) => t(`band_${result?.band_defs?.[i]?.key ?? "clear"}`);
// Under 50 m we advise stopping rather than a crawl speed.
const safeText = (band, kmh) => (kmh == null ? "–" : band === 0 ? t("stop_short") : `${kmh} ${lang === "hi" ? "किमी/घंटा" : "km/h"}`);
/* One duration format everywhere: "45 min", "2 h", "2 h 32 min" (Hindi "2 घंटे 32 मिनट"). */
function dur(minutes) {
  const all = Math.max(0, Math.round(minutes)), h = Math.floor(all / 60), m = all % 60;
  const hi = lang === "hi";
  if (!h) return hi ? `${m} मिनट` : `${m} min`;
  if (!m) return hi ? `${h} घंटे` : `${h} h`;
  return t("dur", { h, m });
}
const seasonLabel = (s) => `${s}-${String((s + 1) % 100).padStart(2, "0")}`;

// ---------- plug-in points for optional features (web/features/<name>.js) ----------
/* window.Kohra: a tiny event bus plus read-only app state. Features listen, never
   edit core files. Events (payload):
     forecast       the /forecast result, after it is shown (also after a ride re-route)
     view           "home" | "plan" | "how", when the tab changes
     lang           "en" | "hi", after the page text has switched
     ride:start     { sim, vehicle, result }
     ride:position  { lat, lon, speed, km, sim, offRoute, accuracy }   speed km/h or null, km along the route
     ride:fogzone   { zone, inside, km, aheadKm }   zone null = no fog ahead; fires when it changes
     ride:arrive    { km, sim }
     ride:end       { km, sim, arrived }
     ride:warning   { kind: "approach" | "enter" | "leave", zone, km }   each fog warning Ride Mode gives
     departure      { index, time }   when the selected departure changes (timeline tap or new forecast)
   Kohra.replan("YYYY-MM-DDTHH:MM") re-runs the forecast for leaving at that time (IST) and shows it.
   Kohra.state: result, trip, selected, lang, view, riding (getters, always current).
   Kohra.i18n({ en: {...}, hi: {...} }) merges a feature's strings (then call t with the key).
   Kohra.api(path, body) calls the API (GET without body, POST with). Mount points:
   #plan-extras, #ride-extras, #how-extras. A throwing listener is logged, never breaks the app. */
window.Kohra = (() => {
  const handlers = {};
  const on = (name, fn) => {
    (handlers[name] ||= []).push(fn);
    return () => off(name, fn);
  };
  const off = (name, fn) => {
    handlers[name] = (handlers[name] || []).filter((f) => f !== fn);
  };
  const emit = (name, payload) => {
    for (const fn of [...(handlers[name] || [])]) {
      try { fn(payload); } catch (e) { console.error(`Kohra "${name}" listener failed`, e); }
    }
  };
  const i18n = (dict) => {
    for (const [code, strings] of Object.entries(dict || {})) {
      if (STRINGS[code]) Object.assign(STRINGS[code], strings);
    }
    applyLanguage();
  };
  const state = {
    get result() { return result; },
    get trip() { return trip; },
    get selected() { return selected; },
    get lang() { return lang; },
    get view() { return currentView(); },
    get riding() { return Kohra.riding; },
    get replay() { return replayDate; },
  };
  return { on, off, emit, i18n, state, t, riding: false, api: (path, body) => api(path, body), fold: (...a) => fold(...a),
    replan: (at) => replan(at), map: () => map, setRoute: (i) => setRoute(i), routeBody: () => routeBody(),
    dur: (m) => dur(m), setReplay: (d) => setReplay(d), check: () => check(), select: (i) => selectDeparture(i),
    /* a "Try again" button for a panel's error line; disabled while the retry runs */
    retry: (fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn secondary retry";
      b.textContent = t("retry");
      b.onclick = async () => { b.disabled = true; try { await fn(); } finally { b.disabled = false; } };
      return b;
    } };
})();

// ---------- collapsible plan sections ----------
// Wraps a panel in <details>: closed by default, the title and a one-line summary in the
// summary bar, open state remembered on this phone. Follows the panel's hidden flag and
// re-reads title and summary whenever the panel re-renders.
function fold(panel, key, summary) {
  const box = document.createElement("details");
  box.className = "fold";
  box.dataset.fold = key;
  const bar = document.createElement("summary");
  const title = document.createElement("b"), line = document.createElement("span");
  title.className = "fold-title";
  line.className = "fold-line";
  bar.append(title, line);
  panel.before(box);
  box.append(bar, panel);
  try { box.open = localStorage.getItem(`kohra-fold-${key}`) === "1"; } catch (_) { /* storage blocked */ }
  box.addEventListener("toggle", () => {
    try { localStorage.setItem(`kohra-fold-${key}`, box.open ? "1" : "0"); } catch (_) { /* storage blocked */ }
  });
  const refresh = () => {
    box.hidden = panel.hidden;
    title.textContent = panel.querySelector(".panel-title")?.firstChild?.textContent || "";
    line.textContent = (summary && summary()) || "";
  };
  new MutationObserver(refresh).observe(panel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  refresh();
  return { refresh, box };
}

// ---------- API and errors ----------
class AppError extends Error {
  constructor(key, vals) {
    super(key);
    this.key = key;
    this.vals = vals;
  }
  get text() { return t(this.key, this.vals); }
}

/* Foggy-morning replay (feature replay): while on, every API call carries replay: <date>, and the
   server answers from the archived forecast for that morning. */
let replayDate = null;
function setReplay(d) {
  if ((d || null) === replayDate) return;
  replayDate = d || null;
  Kohra.emit("replay", replayDate);
}

async function api(path, body) {
  if (replayDate) {
    if (body) body = { ...body, replay: replayDate };
    else path += `${path.includes("?") ? "&" : "?"}replay=${replayDate}`;
  }
  let res;
  try {
    res = await fetch(API + path, {
      signal: AbortSignal.timeout(35000),
      ...(body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (_) {
    throw new AppError("err_offline");
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (data.code === "too_late") throw new AppError("err_late");
  if (data.code === "no_route") throw new AppError("err_no_route");
  if (data.code === "maps") throw new AppError("err_maps");
  if (res.status === 400) {
    const m = String(data.error || "");
    if (/same place/.test(m)) throw new AppError("err_same");
    if (/inside India/.test(m)) throw new AppError("err_india");
    throw new AppError(lang === "hi" ? "err_input_hi" : "err_input", { msg: m }); // server text is English only
  }
  if (res.status === 429) throw new AppError("err_busy");
  if ([502, 503, 504].includes(res.status)) throw new AppError("err_weather");
  throw new AppError("err_other");
}

const asAppError = (e) => {
  if (e instanceof AppError) return e;
  console.error(e);
  return new AppError("err_other");
};

/* Inline error with an optional retry button. Remembers itself so a language switch can redraw it. */
const shownErrors = new Map();
function showError(id, err, retry) {
  const box = $(id);
  if (!err) {
    shownErrors.delete(id);
    box.hidden = true;
    return;
  }
  shownErrors.set(id, [err, retry]);
  box.replaceChildren(document.createTextNode(err.text));
  if (retry) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn";
    b.textContent = t("retry");
    b.onclick = retry;
    box.appendChild(b);
  }
  box.hidden = false;
}

// ---------- map ----------
const map = L.map("map", { zoomControl: true }).setView([28.2, 78.5], 6);
L.tileLayer(TILES, { maxZoom: 14, attribution: TILE_CREDIT }).addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const fogLayer = L.layerGroup().addTo(map);

let routes = {};
let result = null;
let selected = 0;
let model = null;
let track = null;
let trackDays = 7;
let subState = null; // key or AppError shown under the alerts form
const trip = { from: null, to: null }; // {label, lat, lon}
let userPos = null; // [lat, lon] once the user shares location

const shortName = (label) => String(label || "").split(",")[0].trim();

function drawEnds() {
  routeLayer.clearLayers();
  fogLayer.clearLayers();
  const ends = [trip.from, trip.to].filter(Boolean).map((p) => [p.lat, p.lon]);
  ends.forEach((ll, i) => L.circleMarker(ll, { radius: 7, color: "#15171a", weight: 2.5, fillColor: i ? "#15171a" : "#fbfaf7", fillOpacity: 1 }).addTo(routeLayer));
  if (ends.length === 2) map.fitBounds(L.latLngBounds(ends), { padding: [40, 40] });
  else if (ends.length === 1) map.setView(ends[0], 9);
}

function showResult(on) {
  $("result").hidden = !on;
  $("view-plan").classList.toggle("has-result", on); // the answer goes to the top
  if (on) { editTrip(false); tripLine(); } else $("stretches").hidden = true;
}

/* Phones: after Check the form folds into one line ("Greater Noida → Agra · Car · Edit"). */
function tripLine() {
  if (!trip.from || !trip.to) return;
  $("trip-line-text").textContent = `${shortName(trip.from.label)} → ${shortName(trip.to.label)} · ${t(`v_${vehicle()}`)}`;
}
function editTrip(on) {
  $("view-plan").classList.toggle("editing", on);
  $("trip-edit").setAttribute("aria-expanded", String(on));
  $("trip-edit").textContent = t(on ? "edit_close" : "edit_trip");
}
Kohra.on("lang", () => { if (result) { tripLine(); editTrip($("view-plan").classList.contains("editing")); } });
$("trip-edit").onclick = () => {
  const on = !$("view-plan").classList.contains("editing");
  editTrip(on);
  if (on) $("from").focus({ preventScroll: true });
  $("trip-line").scrollIntoView({ block: "start", behavior: "smooth" });
};

// ---------- place search ----------
function setPlace(kind, place) {
  trip[kind] = place;
  $(kind).value = place ? place.label : "";
  result = null;
  showResult(false);
  drawEnds();
}

const placeCache = new Map();
function placeBox(kind) {
  const input = $(kind), list = $(`${kind}-list`);
  let items = [], active = -1, timer = null, seq = 0;

  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const highlight = (i) => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute("aria-selected", String(k === i)));
    if (i >= 0) input.setAttribute("aria-activedescendant", `${kind}-opt-${i}`);
  };
  const render = () => {
    list.replaceChildren(...(items.length ? items : [null]).map((it, i) => {
      const li = document.createElement("li");
      if (!it) {
        li.className = "empty";
        li.textContent = t("no_places");
        return li;
      }
      li.id = `${kind}-opt-${i}`;
      li.setAttribute("role", "option");
      li.textContent = it.label;
      li.onpointerdown = (e) => { e.preventDefault(); choose(i); };
      return li;
    }));
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    highlight(-1);
  };
  async function choose(i) {
    let place = items[i];
    close();
    if (!place) return;
    if (place.lat === undefined) {
      try {
        place = { ...place, ...(await api(`/places?id=${encodeURIComponent(place.place_id)}`)).place, label: place.label };
      } catch (e) {
        return showError("form-error", asAppError(e));
      }
    }
    showError("form-error", null);
    setPlace(kind, { label: place.label, lat: place.lat, lon: place.lon });
  }
  async function search(q) {
    const mine = ++seq;
    const c = userPos || [map.getCenter().lat, map.getCenter().lng];
    // place search is paid per call: a coarse bias (~10 km) and a browser cache for repeats
    const url = `/places?q=${encodeURIComponent(q.toLowerCase())}&near=${c[0].toFixed(1)},${c[1].toFixed(1)}`;
    try {
      const r = placeCache.get(url) || await api(url);
      placeCache.set(url, r);
      if (mine !== seq || document.activeElement !== input) return; // the user typed on, or left
      items = r.results;
      render();
    } catch (_) {
      close(); // search is a helper: the form error appears if they submit without a place
    }
  }
  input.addEventListener("input", () => {
    trip[kind] = null;
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) return close();
    timer = setTimeout(() => search(q), 400);
  });
  input.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = items.length;
      if (n) highlight(e.key === "ArrowDown" ? (active + 1) % n : active <= 0 ? n - 1 : active - 1);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      close();
    }
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}
placeBox("from");
placeBox("to");

$("use-loc").onclick = () => {
  const st = $("loc-status");
  if (!navigator.geolocation) return (st.textContent = t("loc_failed"));
  st.textContent = t("locating");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      st.textContent = "";
      userPos = [pos.coords.latitude, pos.coords.longitude];
      setPlace("from", { label: t("my_location"), lat: +userPos[0].toFixed(5), lon: +userPos[1].toFixed(5) });
    },
    (err) => { st.textContent = t(err.code === err.PERMISSION_DENIED ? "loc_denied" : "loc_failed"); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
};

// ---------- form ----------
function renderQuick() {
  $("quick").replaceChildren(...Object.entries(routes).map(([id, r]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = routeName(id, r.name);
    b.onclick = () => {
      const [a, z] = [r.waypoints[0], r.waypoints[r.waypoints.length - 1]];
      trip.from = { label: r.from, lat: a[0], lon: a[1] };
      setPlace("to", { label: r.to, lat: z[0], lon: z[1] });
      $("from").value = r.from;
      showError("form-error", null);
    };
    return b;
  }));
}

async function loadRoutes() {
  showError("load-error", null);
  if (!API) return showError("load-error", new AppError("config_missing"));
  try {
    routes = await api("/routes");
  } catch (e) {
    return showError("load-error", asAppError(e), loadRoutes);
  }
  renderQuick();
  loadModel();
  loadTrack();
}

const vehicle = () => document.querySelector("input[name=vehicle]:checked")?.value || "car";
try {
  const saved = localStorage.getItem("kohra-vehicle");
  const radio = saved && document.querySelector(`input[name=vehicle][value=${saved}]`);
  if (radio) radio.checked = true;
} catch (_) { /* storage blocked */ }
document.querySelectorAll("input[name=vehicle]").forEach((r) => {
  r.onchange = () => {
    try { localStorage.setItem("kohra-vehicle", r.value); } catch (_) { /* not saved */ }
  };
});

$("leave-mode").onchange = () => {
  const at = $("leave-mode").value === "at";
  $("leave-at-wrap").hidden = !at;
  if (at && !$("leave-at").value) {
    const d = new Date(Date.now() + 3600e3);
    d.setMinutes(0, 0, 0);
    $("leave-at").value = new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  }
};

const inIndia = (p) => p.lat >= 5 && p.lat <= 38 && p.lon >= 67 && p.lon <= 98;
function routeBody() {
  if (!trip.from || !trip.to) throw new AppError("err_trip");
  if (!inIndia(trip.from) || !inIndia(trip.to)) throw new AppError("err_india");
  if (Math.hypot(trip.from.lat - trip.to.lat, (trip.from.lon - trip.to.lon) * Math.cos(trip.from.lat * Math.PI / 180)) < 0.01) throw new AppError("err_same");
  const body = {
    origin: [trip.from.lat, trip.from.lon],
    destination: [trip.to.lat, trip.to.lon],
    vehicle: vehicle(),
    label: `${shortName(trip.from.label)} → ${shortName(trip.to.label)}`,
  };
  // An alternative road picked in the route cards (feature safest-route), only for the same trip
  if (routeChoice.n && routeChoice.key === tripKey(body)) body.route = routeChoice.n;
  return body;
}

const tripKey = (b) => JSON.stringify([b.origin, b.destination, b.vehicle, replayDate]);
/* routeChoice.picked: the rider chose this road on a card; otherwise Check shows the recommended road. */
let routeChoice = { n: 0, key: null, picked: false };
/* Kohra.setRoute(n): forecast road route n (0 = the usual one) of POST /routes/compare for this trip. */
async function setRoute(n) {
  const b = routeBody();
  routeChoice = { n: +n || 0, key: tripKey(b), picked: true };
  // keep the departure the route cards were scored for
  const d = result?.departures?.[selected];
  if (d && selected > 0 && $("leave-mode").value !== "at") {
    $("leave-mode").value = "at";
    $("leave-mode").onchange();
    $("leave-at").value = d.time.slice(0, 16);
  }
  await check();
}

/* The forecast on the recommended road: the safest if clearly safer, else the fastest
   (POST /routes/compare, feature safest-route), run beside the usual forecast. A road the rider
   picked on a card is kept. If the comparison fails, the usual road stays. */
async function forecastRecommended(body) {
  const key = tripKey(body);
  const picked = routeChoice.picked && routeChoice.key === key;
  if (picked || !(window.KOHRA_FEATURES || []).includes("safest-route")) return scored(api("/forecast", body));
  const cbody = { ...body };
  delete cbody.route;
  // One after the other: the comparison fetches (and caches) all roads in one paid route call,
  // so the forecast that follows reads them from the cache.
  const cmp = await api("/routes/compare", cbody).catch(() => null);
  if (!cmp?.routes?.length) { delete body.route; return scored(api("/forecast", body)); }
  Kohra.compared = { key, data: cmp };
  const rec = cmp.safest ?? cmp.fastest ?? 0;
  routeChoice = { n: rec, key, picked: false };
  const km = cmp.routes.find((r) => r.route === rec)?.distance_km;
  return scored(api("/forecast", { ...body, route: rec }), km);
}

/* The wait, told in steps: road found, stretches checked, departures scored. */
let stepTimer = null;
function step(key, vals) {
  $("go").textContent = t(key, vals);
  $("go-status").textContent = t(key, vals);
}
function scored(p, km) {
  // ~10 km between scored points, at most ~40 (geo.step_for)
  step(km ? "step_stretches" : "step_stretches_any", km ? { n: Math.round(km / Math.max(10, km / 40)) + 1 } : {});
  clearTimeout(stepTimer);
  stepTimer = setTimeout(() => step("step_departures", { n: 18 }), 1200);
  return p.finally(() => clearTimeout(stepTimer));
}

async function check() {
  const btn = $("go");
  showError("form-error", null);
  btn.disabled = true;
  step("step_road");
  try {
    const body = routeBody();
    if ($("sleep").value !== "") body.sleep_hours = +$("sleep").value;
    if ($("leave-mode").value === "at") body.depart_at = $("leave-at").value;
    result = await forecastRecommended(body);
    // The answer is about leaving now (or at the planned time); the timeline shows the alternatives.
    const pick = result.departures.findIndex((d) => d.time === result.planned?.time);
    selected = Math.max(0, pick);
    renderResult();
    Kohra.emit("forecast", result);
    $("result").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    // Never leave an old forecast on screen next to an error.
    result = null;
    showResult(false);
    drawEnds();
    const err = asAppError(e);
    showError("form-error", err, ["err_trip", "err_input", "err_input_hi", "err_same", "err_india", "err_late", "err_no_route"].includes(err.key) ? null : check);
    $("form-error").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } finally {
    clearTimeout(stepTimer);
    btn.disabled = false;
    btn.textContent = t("go");
    $("go-status").textContent = "";
  }
}
// a Check from the form is always about today
$("go").onclick = () => { setReplay(null); check(); };

/* Kohra.replan: the forecast again, for leaving at `at` (IST, "YYYY-MM-DDTHH:MM"). */
async function replan(at) {
  $("leave-mode").value = "at";
  $("leave-mode").onchange();
  $("leave-at").value = String(at).slice(0, 16);
  $("more").open = true;
  await check();
}

// ---------- results ----------
/* One plain answer per departure: green, yellow or red. */
function tone(d) {
  if (!d) return "green";
  if (d.level === "high" || d.level === "severe" || d.stop_km != null) return "red";
  if (d.level === "moderate" || d.safe_kmh != null) return "yellow";
  return "green";
}

function verdict(d) {
  const isNow = d === result.departures[0] && !result.planned;
  const best = result.best;
  const better = best && best.time !== d.time && tone(best) !== "red";
  const c = tone(d);
  const head =
    c === "green" ? (isNow ? t("v_green_now") : t("v_green_at", { time: fmt(d.time) }))
    : c === "yellow" ? t("v_yellow")
    : better ? t("v_red_better", { time: fmt(best.time) }) : t("v_red_avoid");
  const sub = [];
  if (c === "green") sub.push(t("v_green_sub"));
  if (d.stop_km != null) sub.push(t("v_stop_sub", { km: Math.round(d.stop_km) }));
  if (d.safe_kmh != null) sub.push(t("v_slow_sub", { km: Math.round(d.safe_km), vis: visShort(d.safe_band), v: d.safe_kmh }));
  else if (c !== "green") sub.push(t("v_yellow_sub"));
  if (c === "red" && !better && best && best.time !== d.time) sub.push(t("v_least", { time: fmt(best.time) }));
  if (c === "yellow" && better && tone(best) === "green") sub.push(t("v_clear_at", { time: fmt(best.time) }));
  return { c, when: isNow ? t("when_now") : t("when_at", { time: fmt(d.time) }), head, sub: sub.join(" ") };
}
const visShort = (b) => t(`vis_${result.band_defs[b]?.key ?? "clear"}`);

function renderResult() {
  showResult(true);
  const mins = result.duration_min;
  $("trip-sum").textContent = result.routed
    ? t("trip_sum", { km: Math.round(result.distance_km), veh: t(`veh_${result.vehicle}`), dur: dur(mins) })
    : "";
  const r = result.readiness;
  $("tired").hidden = !r.tired;
  if (r.tired) $("tired").textContent = t("tired", { h: r.sleep_hours });
  if (!result.departures.length) return;
  result.route = result.route || RideCore.prepareRoute(result.path || result.points.map((p) => [p.lat, p.lon]));
  drawTimeline();
  selectDeparture(selected);
}

function drawTimeline() {
  const deps = result.departures;
  // On a phone, draw at close to real size so labels stay readable.
  const W = Math.max(320, Math.min(640, $("timeline").clientWidth || 640));
  const H = 150, left = 4, right = 4, pad = 24, bw = (W - left - right) / deps.length;
  const ns = "http://www.w3.org/2000/svg";
  const make = (tag, attrs, text) => {
    const n = document.createElementNS(ns, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const svg = make("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": t("timeline_label") });
  // Height = how bad the worst stretch is; colour = the same answer as the box above.
  const top = Math.max(0.2, ...deps.map((d) => d.risk * 1.15));
  const y = (p) => H - pad - (p / top) * (H - pad * 2);
  deps.forEach((d, i) => {
    const h = Math.max(6, H - pad - y(d.risk)), x = left + i * bw, c = tone(d);
    const tip = t("bar_tip", { time: fmt(d.time), ans: t(`ans_${c}`) });
    const g = make("g", { class: "bar", tabindex: 0, role: "button", "aria-label": tip, "data-i": i });
    g.appendChild(make("title", {}, tip));
    g.appendChild(make("rect", { x, y: 0, width: bw, height: H, class: "hit" }));
    g.appendChild(make("rect", { x: x + 2, y: H - pad - h, width: Math.max(4, bw - 4), height: h, rx: 3, fill: TONE_COLORS[c], class: "fill" }));
    if (i % 3 === 0) g.appendChild(make("text", { x: x + bw / 2, y: H - 6, class: "tick" }, d.time.slice(11, 16)));
    if (d.time === result.best.time) g.appendChild(make("text", { x: x + bw / 2, y: H - pad - h - 6, class: "star" }, "★"));
    g.onclick = () => selectDeparture(i);
    g.onkeydown = (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      selectDeparture(i);
    };
    svg.appendChild(g);
  });
  $("timeline").replaceChildren(svg);
}

/* Band and hour at each forecast point, for leaving at departure d. */
function pointHours(d) {
  const k0 = result.times.indexOf(d.time);
  return result.points.map((p) => {
    const eta = p.eta_h ?? p.km / result.speed_kmh;
    return { eta, k: Math.min(result.times.length - 1, k0 + Math.round(eta)) };
  });
}

function drawRoute(d) {
  fogLayer.clearLayers();
  routeLayer.clearLayers();
  const route = result.route, pts = result.points, at = pointHours(d);
  L.polyline(route.path, { color: "#fbfaf7", weight: 9, opacity: 0.9 }).addTo(routeLayer); // a halo lifts the line off the map
  L.polyline(route.path, { color: ROUTE_COLOR, weight: 5, opacity: 0.9 }).addTo(routeLayer);
  pts.forEach((p, i) => {
    const { eta, k } = at[i], band = result.bands?.[i][k] ?? 4;
    if (band <= 2) {
      const a = i ? (pts[i - 1].km + p.km) / 2 : 0, b = i < pts.length - 1 ? (p.km + pts[i + 1].km) / 2 : p.km;
      L.polyline(RideCore.slice(route, a, b), { color: BAND_COLORS[band], weight: 9, opacity: 0.95, interactive: false }).addTo(fogLayer);
    }
    L.circleMarker([p.lat, p.lon], {
      radius: 4, color: "#15171a", weight: 1, fillColor: band <= 2 ? BAND_COLORS[band] : "#fbfaf7", fillOpacity: 1,
    })
      .bindPopup(t("popup", {
        km: Math.round(p.km), time: fmt(new Date(new Date(d.time).getTime() + eta * 3600e3)),
        vis: result.bands ? bandName(result.bands[i][k]) : "–", safe: safeText(result.bands?.[i][k], result.safe_kmh?.[i][k]),
      }))
      .addTo(fogLayer);
  });
  stretchList(d, at);
}

/* The coloured stretches as a list (text alternative to the map): consecutive points with the same band. */
function stretchList(d, at) {
  const pts = result.points, rows = [];
  pts.forEach((p, i) => {
    const k = at[i].k, band = result.bands?.[i][k] ?? 4;
    const a = i ? Math.round((pts[i - 1].km + p.km) / 2) : 0, b = Math.round(i < pts.length - 1 ? (p.km + pts[i + 1].km) / 2 : p.km);
    const last = rows[rows.length - 1];
    if (last && last.band === band) { last.b = b; last.safe = Math.min(last.safe ?? Infinity, result.safe_kmh?.[i][k] ?? Infinity); }
    else rows.push({ band, a, b, safe: result.safe_kmh?.[i][k] ?? null });
  });
  const fog = rows.filter((r) => r.band <= 2);
  $("stretch-list").replaceChildren(...(fog.length ? fog : [null]).map((r) => {
    const li = document.createElement("li");
    li.textContent = !r ? t("st_none") : t("st_row", { a: r.a, b: r.b, vis: bandName(r.band), safe: safeText(r.band, Number.isFinite(r.safe) ? r.safe : null) });
    return li;
  }));
  $("stretches").hidden = false;
}

function selectDeparture(i) {
  selected = i;
  const d = result.departures[i];
  document.querySelectorAll("#timeline .bar").forEach((g) => g.classList.toggle("active", +g.dataset.i === i));
  const v = verdict(d);
  $("verdict").className = `verdict ${v.c}`;
  $("verdict-head").replaceChildren(
    Object.assign(document.createElement("small"), { textContent: v.when }),
    document.createTextNode(v.head),
  );
  $("verdict-sub").textContent = v.sub;
  drawRoute(d);
  if (!$("view-plan").hidden) {
    map.invalidateSize(); // the panels beside the map may have grown
    map.fitBounds(L.latLngBounds(result.route.path), { padding: [30, 30] });
  }
  $("ride-sim").textContent = t("ride_sim", { time: fmt(d.time) });
  $("selected").textContent = t("selected", { time: fmt(d.time) }) + (d.time === result.best.time ? ` · ${t("safest")}` : "");
  Kohra.emit("departure", { index: i, time: d.time });
}

// ---------- alerts ----------
function renderSubscribe() {
  const st = $("sub-status");
  st.textContent = subState instanceof AppError ? subState.text : subState ? t(subState) : "";
  st.classList.toggle("bad", subState instanceof AppError);
}

$("alert-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = $("subscribe");
  btn.disabled = true;
  subState = "subscribing";
  renderSubscribe();
  try {
    const body = { ...routeBody(), email: $("email").value.trim(), depart_time: $("depart-time").value, lang };
    if ($("sleep").value !== "") body.sleep_hours = +$("sleep").value;
    const out = await api("/subscribe", body);
    subState = out.confirmed ? "subscribed_more" : "subscribed";
  } catch (e) {
    const err = asAppError(e);
    subState = err.key === "err_weather" ? new AppError("err_other") : err;
  } finally {
    btn.disabled = false;
  }
  renderSubscribe();
};

const alertsFold = fold($("alerts"), "alerts", () => (subState === "subscribed" || subState === "subscribed_more" ? t(subState) : t("fold_alerts", { time: $("depart-time").value })));
$("depart-time").addEventListener("change", () => alertsFold.refresh());

// ---------- cards ----------
function cards(box, list) {
  box.replaceChildren(...list.map(([label, value, sub]) => {
    const d = document.createElement("div");
    d.className = "metric";
    for (const [tag, text] of [["span", label], ["b", value], ["small", sub]]) {
      const n = document.createElement(tag);
      n.textContent = text;
      d.appendChild(n);
    }
    return d;
  }));
}

// ---------- track record ----------
async function loadTrack() {
  showError("track-error", null);
  const days = trackDays;
  try {
    const r = await api(`/track-record?days=${days}`);
    if (days !== trackDays) return; // the user switched while this was loading
    track = r;
    renderTrack();
  } catch (_) {
    track = null;
    $("track-body").hidden = true;
    showError("track-error", new AppError("err_track"), loadTrack);
  }
}

function renderTrack() {
  document.querySelectorAll("[data-days]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.days === trackDays)));
  if (!track) return;
  $("track-hint").textContent = t("track_hint", { n: track.airports });
  const days = track.daily, has = days.length > 0;
  $("track-body").hidden = !has;
  $("track-empty").hidden = has;
  if (!has) return;
  const c = track.totals, foggy = c.hits + c.misses, warned = c.hits + c.false_alarms;
  cards($("track-cards"), [
    [t("caught"), foggy ? pct(track.recall) : t("none"), foggy ? t("caught_sub", { a: c.hits, b: foggy }) : t("no_fog")],
    [t("right"), warned ? pct(track.precision) : t("none"), warned ? t("right_sub", { a: c.hits, b: warned }) : t("no_warn")],
    [t("checked"), c.hours.toLocaleString(locale()), t("checked_sub", { live: track.live_days, back: track.backfill_days })],
  ]);
  const src = (d) => t(d.source);
  Charts.stacked($("track-chart"), {
    title: t("track_chart"), names: [t("hits"), t("misses"), t("false_alarms")],
    days: days.map((d) => ({
      label: fmtDay(d.date), parts: [d.hits, d.misses, d.false_alarms],
      tip: t("track_tip", { day: fmtDay(d.date), h: d.hits, m: d.misses, f: d.false_alarms, src: src(d) }),
    })),
    tableText: t("table"), head: [t("day"), t("hits"), t("misses"), t("false_alarms"), t("source")],
    rows: days.map((d) => [fmtDay(d.date), d.hits, d.misses, d.false_alarms, src(d)]),
  });
  $("track-note").textContent = track.backfill_days ? t("backfill_note") : "";
}

document.querySelectorAll("[data-days]").forEach((b) => {
  b.onclick = () => {
    trackDays = +b.dataset.days;
    renderTrack();
    loadTrack();
  };
});

// ---------- model card ----------
async function loadModel() {
  try {
    model = await api("/model");
    renderModel();
  } catch (_) {
    /* the model card is extra: the forecast works without it */
  }
}

const LEVELS = ["very_dense", "dense", "moderate", "fog"];

function table(el, head, rows) {
  // data-label lets a phone show each row as a small stacked card (style.css)
  const tr = (cells, tag) => {
    const r = document.createElement("tr");
    cells.forEach((c, i) => {
      const cell = Object.assign(document.createElement(tag), { textContent: c });
      if (tag === "td") cell.dataset.label = head[i];
      r.appendChild(cell);
    });
    return r;
  };
  const thead = document.createElement("thead"), tbody = document.createElement("tbody");
  thead.appendChild(tr(head, "th"));
  rows.forEach((row) => tbody.appendChild(tr(row, "td")));
  el.classList.add("stack");
  el.replaceChildren(thead, tbody);
}

function renderModel() {
  const m = model?.metrics, dn = m?.dense, fg = m?.fog, data = m?.data;
  const n = data ? data.stations.length : 19, w = data ? data.seasons[1] - data.seasons[0] : 16;
  // These strings are ours and contain only <b>; the values are numbers.
  ["how1", "how2", "how3"].forEach((k) => { $(k).innerHTML = t(k, { n, w }); });
  renderSafeTable();
  renderStatic();
  if (!dn) return;
  cards($("metrics"), [
    [t("recall"), pct(dn.recall), t("rule", { v: pct(dn.baseline_rule.recall) })],
    [t("precision"), pct(dn.precision), t("rule", { v: pct(dn.baseline_rule.precision) })],
    [t("prauc"), f2(dn.pr_auc), t("chance", { v: f2(dn.base_rate) })],
    [t("prauc_fog"), f2(fg.pr_auc), t("chance", { v: f2(fg.base_rate) })],
  ]);
  $("model-note").textContent = t("model_note", {
    w: data.test_seasons.map(seasonLabel).join(", "), h: (data.rows_train + data.rows_val + data.rows_test).toLocaleString(locale()),
  });
  const mean = model.backtest?.mean || {};
  table($("levels-table"), [t("lv_level"), t("lv_vis"), "PR-AUC", t("bt_chance"), t("caught_short"), t("right_short"), t("lv_thr"), t("lv_bt")],
    LEVELS.filter((k) => m[k]).map((k) => [
      t(`lv_${k}`), t(`lvv_${k}`), f2(m[k].pr_auc), f2(m[k].base_rate), pct(m[k].recall), pct(m[k].precision),
      pct(m[k].threshold), mean[k] ? f2(mean[k].pr_auc) : "–",
    ]));
  if (m.bands) $("bands-note").textContent = t("bands_note", { e: pct(m.bands.exact), w1: pct(m.bands.within_one), worse: pct(m.bands.worse_than_band_in_fog) });
  // One small chart per fog level, for calibration and for the backtest.
  const levels = LEVELS.filter((k) => m[k]);
  const name = (k) => `${t(`lv_${k}`)} (${t(`lvv_${k}`)})`;
  const slots = (id) => {
    const divs = levels.map(() => document.createElement("div"));
    $(id).replaceChildren(...divs);
    return divs;
  };
  if (dn.reliability) {
    $("rel-head").textContent = t("rel_title");
    slots("reliability-charts").forEach((el, i) => {
      const bins = m[levels[i]].reliability || [];
      Charts.reliability(el, {
        title: name(levels[i]), name: t("rel_name"), idealName: t("rel_ideal"), bins,
        tip: (b) => t("rel_tip", { p: pct(b.p), o: pct(b.obs), n: b.n.toLocaleString(locale()) }),
        tableText: t("table"), head: [t("rel_head"), t("rel_obs"), t("hours")],
        rows: bins.map((b) => [pct(b.p), pct(b.obs), b.n.toLocaleString(locale())]),
      });
    });
  }
  if (model.backtest) {
    const ws = model.backtest.winters;
    $("bt-head").textContent = t("bt_title", { n: ws.length });
    slots("backtest-charts").forEach((el, i) => {
      const k = levels[i];
      Charts.columns(el, {
        title: name(k), valueName: "PR-AUC", refName: t("bt_chance"),
        items: ws.map((x) => ({
          label: x.label, value: x[k].pr_auc, ref: x[k].base_rate,
          tip: t("bt_tip", { w: x.label, a: f2(x[k].pr_auc), c: f2(x[k].base_rate), r: pct(x[k].recall), p: pct(x[k].precision) }),
        })),
        tableText: t("table"), head: [t("winter"), t("airports"), "PR-AUC", t("bt_chance"), t("caught_short"), t("right_short")],
        rows: ws.map((x) => [x.label, x.stations, f2(x[k].pr_auc), f2(x[k].base_rate), pct(x[k].recall), pct(x[k].precision)]),
      });
    });
  }
}

/* Same formula and constants as src/kohra/safety.py. */
const SAFETY = { reaction: 2.5, wet: 0.7, margin: 0.75, decel: { car: 3.4, bike: 2.5, truck: 2.0 }, max: { car: 120, bike: 80, truck: 80 } };
function renderSafeTable() {
  const speed = (veh, sightM) => {
    const a = SAFETY.decel[veh] * SAFETY.wet, tr = SAFETY.reaction;
    const v = a * (Math.sqrt(tr * tr + (2 * sightM) / a) - tr) * 3.6;
    return v >= SAFETY.max[veh] ? t("road_limit_max", { v: SAFETY.max[veh] }) : `${Math.max(10, Math.floor(v / 5) * 5)} ${t("ride_kmh")}`;
  };
  const vehs = ["car", "bike", "truck"];
  const rows = [["very_dense", 0], ["dense", 50], ["moderate", 200], ["shallow", 500]].map(([k, lo]) => {
    const d = lo * SAFETY.margin;
    return [t(`vis_${k}`), `${d} m`, ...vehs.map((v) => (lo === 0 ? t("stop_short") : speed(v, d)))];
  });
  table($("safe-table"), [t("lv_vis"), t("safe_plan"), t("v_car"), t("v_bike"), t("v_truck")], rows);
}

/* Data sources, architecture and limitations: our own strings, links built here. */
function renderStatic() {
  const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  $("sources").innerHTML = [
    t("src_metar", { l: link("https://mesonet.agron.iastate.edu/request/download.phtml", "Iowa Environmental Mesonet") }),
    t("src_era5", { l: link("https://open-meteo.com/en/docs/historical-weather-api", "Open-Meteo") }),
    t("src_live", { l: link("https://open-meteo.com/", "Open-Meteo") }),
    t("src_loc", { l: link("https://aws.amazon.com/location/", "Amazon Location Service") }),
    t("src_map", { l: link("https://www.openstreetmap.org/copyright", "OpenStreetMap") }),
    t("src_imd", { l: link("https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html", "IMD") }),
  ].map((x) => `<li>${x}</li>`).join("");
  $("limits").innerHTML = ["lim1", "lim2", "lim3", "lim4", "lim5", "lim6"].map((k) => `<li>${t(k)}</li>`).join("");
  const flows = [
    ["arch_req", [t("arch_phone"), "AWS Amplify Hosting", "Amazon API Gateway", "AWS Lambda · " + t("arch_forecast"), "XGBoost ×4"],
      ["Open-Meteo", "Amazon Location Service", "Amazon DynamoDB"]],
    ["arch_alerts", ["Amazon EventBridge · " + t("arch_hourly"), "AWS Lambda · sweep", "Amazon SNS", t("arch_email")]],
    ["arch_track", ["Amazon EventBridge · 18:00 IST", "AWS Lambda · verify", "METAR", "Amazon DynamoDB"]],
    ["arch_ops", ["Amazon CloudWatch " + t("arch_alarms"), "Amazon SNS", t("arch_operator")]],
    ["arch_ask", [t("arch_phone"), "Amazon API Gateway", "AWS Lambda", "Amazon Bedrock · Nova Lite", "Amazon Polly"]],
    ["arch_backup", ["AWS Lambda", "Groq · Qwen", t("arch_rules")]],
    ["arch_safe", [t("arch_phone"), "AWS Lambda", "Amazon DynamoDB", "Amazon SNS", t("arch_family")]],
    ["arch_train", ["METAR + ERA5", "ml/train.py · XGBoost", "AWS Lambda"]],
  ];
  const esc = (x) => x.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  $("arch").innerHTML = flows.map(([title, chain, side]) =>
    `<div class="flow"><h3>${t(title)}</h3><div class="chain">${chain.map((x) => `<span class="node">${esc(x)}</span>`).join('<span class="arrow" aria-hidden="true">→</span>')}</div>` +
    (side ? `<div class="chain side-calls"><span class="hint">${t("arch_calls")}</span>${side.map((x) => `<span class="node small">${esc(x)}</span>`).join("")}</div>` : "") +
    "</div>").join("") + `<p class="hint">${t("arch_note")}</p>`;
}

// ---------- language ----------
function renderFooter() {
  const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  // version = the cache stamp on the scripts (YYYYMMDDNN)
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v") || "";
  const day = v.length >= 8 ? new Date(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T00:00`).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }) : "";
  $("footer").innerHTML = t("footer", {
    imd: link("https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html", "IMD"),
    om: link("https://open-meteo.com/", "Open-Meteo"),
  }) + " · " + t("footer_more", { gh: link("https://github.com/lakshuki63/kohra-alert", "GitHub"), v, day });
}

function renderAll() {
  applyLanguage();
  renderFooter();
  renderModel();
  renderTrack();
  renderSubscribe();
  if (Object.keys(routes).length) renderQuick();
  if (result) renderResult();
  for (const [id, [err, retry]] of [...shownErrors]) showError(id, err, retry);
}

// ---------- tabs: #plan and #how, shareable ----------
function currentView() {
  const h = location.hash;
  if (h === "#how" || h === "#model") return "how";
  if (h === "#plan" || h.startsWith("#plan")) return "plan";
  return "home"; // no hash, or #home: the landing page
}
let lastView = null;
/* A title per view, so tabs, history and shared links say where you are. */
function setTitle() {
  document.title = t({ home: "title", plan: "title_plan", how: "title_how" }[currentView()]);
}
function showView() {
  const v = currentView();
  setTitle();
  for (const name of ["home", "plan", "how"]) $(`view-${name}`).hidden = name !== v;
  if (v !== lastView) Kohra.emit("view", (lastView = v));
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", String(a.dataset.view === v)));
  if (v === "plan") {
    map.invalidateSize();
    if (result) map.fitBounds(L.latLngBounds(result.route.path), { padding: [30, 30] });
  }
}
window.addEventListener("hashchange", () => {
  showView();
  window.scrollTo(0, 0);
});

$("lang").onclick = () => {
  setLanguage(lang === "en" ? "hi" : "en");
  renderAll();
  setTitle();
  Kohra.emit("lang", lang);
};

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!result) return;
    drawTimeline();
    selectDeparture(selected);
  }, 200);
});

renderAll();
showView();
loadRoutes();
