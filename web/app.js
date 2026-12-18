"use strict";

const API = (window.KOHRA_API || "").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);
const COLORS = { low: "#3fb68b", moderate: "#e8c547", high: "#f08a3c", severe: "#e5484d" };

// Same rule as risk_level() in src/kohra/route.py.
const level = (p, thr) => (p >= Math.max(0.4, 2 * thr) ? "severe" : p >= thr ? "high" : p >= 0.4 * thr ? "moderate" : "low");
const pct = (p) => `${Math.round(p * 100)}%`;
const f2 = (v) => v.toFixed(2);
const fmt = (iso) =>
  new Date(iso).toLocaleString(locale(), { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDay = (d) => new Date(`${d}T00:00`).toLocaleDateString(locale(), { day: "numeric", month: "short" });
const bandName = (i) => t(`band_${result?.band_defs?.[i]?.key ?? "clear"}`);
// Under 50 m we advise stopping rather than a crawl speed.
const safeText = (band, kmh) => (kmh == null ? "–" : band === 0 ? t("stop_short") : `${kmh} ${lang === "hi" ? "किमी/घंटा" : "km/h"}`);
const seasonLabel = (s) => `${s}-${String((s + 1) % 100).padStart(2, "0")}`;

// ---------- API and errors ----------
class AppError extends Error {
  constructor(key, vals) {
    super(key);
    this.key = key;
    this.vals = vals;
  }
  get text() { return t(this.key, this.vals); }
}

async function api(path, body) {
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
  if (res.status === 400) throw new AppError("err_input", { msg: data.error || "" });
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
    b.className = "secondary";
    b.textContent = t("retry");
    b.onclick = retry;
    box.appendChild(b);
  }
  box.hidden = false;
}

// ---------- map ----------
const map = L.map("map", { zoomControl: true }).setView([28.2, 78.5], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 12,
  attribution: "© OpenStreetMap contributors",
}).addTo(map);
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
  ends.forEach((ll, i) => L.circleMarker(ll, { radius: 7, color: i ? "#e5484d" : "#3fb68b", weight: 3, fillOpacity: 0.9 }).addTo(routeLayer));
  if (ends.length === 2) map.fitBounds(L.latLngBounds(ends), { padding: [40, 40] });
  else if (ends.length === 1) map.setView(ends[0], 9);
}

// ---------- place search ----------
function setPlace(kind, place) {
  trip[kind] = place;
  $(kind).value = place ? place.label : "";
  result = null;
  $("result").hidden = true;
  drawEnds();
}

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
    try {
      const r = await api(`/places?q=${encodeURIComponent(q)}&near=${c[0].toFixed(3)},${c[1].toFixed(3)}`);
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
    timer = setTimeout(() => search(q), 300);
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

function routeBody() {
  if (!trip.from || !trip.to) throw new AppError("err_trip");
  return {
    origin: [trip.from.lat, trip.from.lon],
    destination: [trip.to.lat, trip.to.lon],
    vehicle: vehicle(),
    label: `${shortName(trip.from.label)} → ${shortName(trip.to.label)}`,
  };
}

async function check() {
  const btn = $("go");
  showError("form-error", null);
  btn.disabled = true;
  btn.textContent = t("going");
  try {
    const body = routeBody();
    if ($("sleep").value !== "") body.sleep_hours = +$("sleep").value;
    if ($("leave-mode").value === "at") body.depart_at = $("leave-at").value;
    result = await api("/forecast", body);
    const pick = result.departures.findIndex((d) => d.time === (result.planned || result.best)?.time);
    selected = Math.max(0, pick);
    renderResult();
    $("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (e) {
    // Never leave an old forecast on screen next to an error.
    result = null;
    $("result").hidden = true;
    drawEnds();
    const err = asAppError(e);
    showError("form-error", err, ["err_trip", "err_input", "err_late", "err_no_route"].includes(err.key) ? null : check);
    $("form-error").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } finally {
    btn.disabled = false;
    btn.textContent = t("go");
  }
}
$("go").onclick = check;

// ---------- results ----------
function renderResult() {
  $("result").hidden = false;
  const ref = result.planned || result.departures[0];
  const adv = $("advice");
  adv.textContent = (lang === "hi" && result.advice_hi) || result.advice;
  adv.className = `advice ${ref ? ref.level : "low"}`;
  const mins = result.duration_min;
  $("trip-sum").textContent = result.routed
    ? t("trip_sum", { km: Math.round(result.distance_km), veh: t(`veh_${result.vehicle}`), dur: t("dur", { h: Math.floor(mins / 60), m: mins % 60 }) })
    : "";

  const r = result.readiness;
  $("tired").hidden = !r.tired;
  if (r.tired) $("tired").textContent = t("tired", { h: r.sleep_hours, from: pct(result.threshold / r.factor), to: pct(result.threshold) });

  if (!result.departures.length) return;
  drawTimeline();
  selectDeparture(selected);
}

function drawTimeline() {
  const deps = result.departures;
  // On a phone, draw at close to real size so labels stay readable.
  const W = Math.max(320, Math.min(640, $("timeline").clientWidth || 640));
  const H = 180, left = 34, right = 6, pad = 24, bw = (W - left - right) / deps.length;
  const ns = "http://www.w3.org/2000/svg";
  const make = (tag, attrs, text) => {
    const n = document.createElementNS(ns, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const svg = make("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": t("timeline_label") });

  // Scale to the data so small risks stay readable; the dashed line is the alert threshold.
  const top = Math.min(1, Math.max(0.25, result.threshold * 1.3, ...deps.map((d) => d.risk * 1.15)));
  const y = (p) => H - pad - (p / top) * (H - pad * 2);
  for (const v of [0, top / 2, top]) svg.appendChild(make("text", { x: 2, y: y(v) + 4, class: "axis" }, pct(v)));

  deps.forEach((d, i) => {
    const h = Math.max(3, H - pad - y(d.risk)), x = left + i * bw;
    const tip = t("bar_tip", { time: fmt(d.time), risk: pct(d.risk) });
    const g = make("g", { class: "bar", tabindex: 0, role: "button", "aria-label": tip, "data-i": i });
    g.appendChild(make("title", {}, tip));
    g.appendChild(make("rect", { x, y: 0, width: bw, height: H, class: "hit" }));
    g.appendChild(make("rect", { x: x + 2, y: H - pad - h, width: Math.max(4, bw - 4), height: h, rx: 3, fill: COLORS[d.level], class: "fill" }));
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
  svg.appendChild(make("line", { x1: left, x2: W - right, y1: y(result.threshold), y2: y(result.threshold), class: "thr" }));
  $("timeline").replaceChildren(svg);
}

function selectDeparture(i) {
  selected = i;
  const d = result.departures[i];
  document.querySelectorAll("#timeline .bar").forEach((g) => g.classList.toggle("active", +g.dataset.i === i));
  const k0 = result.times.indexOf(d.time);
  fogLayer.clearLayers();
  routeLayer.clearLayers();
  const latlngs = result.path || result.points.map((p) => [p.lat, p.lon]);
  L.polyline(latlngs, { color: "#7cc4ff", weight: 5, opacity: 0.7 }).addTo(routeLayer);
  result.points.forEach((p, idx) => {
    const eta = p.eta_h ?? p.km / result.speed_kmh;
    const k = Math.min(result.times.length - 1, k0 + Math.round(eta));
    const dense = result.dense[idx][k], fog = result.fog[idx][k];
    L.circleMarker([p.lat, p.lon], {
      radius: 7 + dense * 8, color: "#0b1320", weight: 1, fillColor: COLORS[level(dense, result.threshold)], fillOpacity: 0.95,
    })
      .bindPopup(t("popup", {
        km: Math.round(p.km), time: fmt(new Date(new Date(d.time).getTime() + eta * 3600e3)),
        vis: result.bands ? bandName(result.bands[idx][k]) : "–", safe: safeText(result.bands?.[idx][k], result.safe_kmh?.[idx][k]), dense: pct(dense), fog: pct(fog),
      }))
      .addTo(fogLayer);
  });
  map.invalidateSize(); // the panels beside the map may have grown
  map.fitBounds(L.latLngBounds(latlngs), { padding: [30, 30] });
  $("ride-sim").textContent = t("ride_sim", { time: fmt(d.time) });
  $("selected").textContent =
    t("selected", { time: fmt(d.time), risk: pct(d.risk), km: Math.round(d.worst_km), total: Math.round(result.distance_km) }) +
    (d.time === result.best.time ? ` · ${t("safest")}` : "") +
    (d.stop_km != null ? ` · ${t("sel_stop", { km: Math.round(d.stop_km) })}` : "") +
    (d.safe_kmh != null ? ` · ${t("sel_safe", { v: d.safe_kmh, km: Math.round(d.safe_km), band: bandName(d.safe_band) })}` : "");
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
    await api("/subscribe", body);
    subState = "subscribed";
  } catch (e) {
    const err = asAppError(e);
    subState = err.key === "err_weather" ? new AppError("err_other") : err;
  } finally {
    btn.disabled = false;
  }
  renderSubscribe();
};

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

function renderModel() {
  const dn = model?.metrics?.dense, fg = model?.metrics?.fog, data = model?.metrics?.data;
  const n = data ? data.stations.length : 19, w = data ? data.seasons[1] - data.seasons[0] : 16;
  // These strings are ours and contain only <b>; the values are numbers.
  ["how1", "how2", "how3"].forEach((k) => { $(k).innerHTML = t(k, { n, w }); });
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
  if (dn.reliability) {
    Charts.reliability($("reliability-chart"), {
      title: t("rel_title"), name: t("rel_name"), idealName: t("rel_ideal"), bins: dn.reliability,
      tip: (b) => t("rel_tip", { p: pct(b.p), o: pct(b.obs), n: b.n.toLocaleString(locale()) }),
      tableText: t("table"), head: [t("rel_head"), t("rel_obs"), t("hours")],
      rows: dn.reliability.map((b) => [pct(b.p), pct(b.obs), b.n.toLocaleString(locale())]),
    });
  }
  if (model.backtest) {
    const ws = model.backtest.winters;
    Charts.columns($("backtest-chart"), {
      title: t("bt_title"), valueName: "PR-AUC", refName: t("bt_chance"),
      items: ws.map(({ label, dense: d }) => ({
        label, value: d.pr_auc, ref: d.base_rate,
        tip: t("bt_tip", { w: label, a: f2(d.pr_auc), c: f2(d.base_rate), r: pct(d.recall), p: pct(d.precision) }),
      })),
      tableText: t("table"), head: [t("winter"), t("airports"), "PR-AUC", t("bt_chance"), t("caught_short"), t("right_short")],
      rows: ws.map((x) => [x.label, x.stations, f2(x.dense.pr_auc), f2(x.dense.base_rate), pct(x.dense.recall), pct(x.dense.precision)]),
    });
  }
}

// ---------- language ----------
function renderFooter() {
  const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  $("footer").innerHTML = t("footer", {
    imd: link("https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html", "IMD"),
    om: link("https://open-meteo.com/", "Open-Meteo"),
  });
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

$("lang").onclick = () => {
  setLanguage(lang === "en" ? "hi" : "en");
  renderAll();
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
loadRoutes();
