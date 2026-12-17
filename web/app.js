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
let custom = [];
let result = null;
let selected = 0;
let model = null;
let track = null;
let trackDays = 7;
let subState = null; // key or AppError shown under the alerts form

function drawRoute(waypoints) {
  routeLayer.clearLayers();
  fogLayer.clearLayers();
  if (waypoints.length === 0) return;
  waypoints.forEach((w) => L.circleMarker(w, { radius: 4, color: "#5b7cfa", weight: 2 }).addTo(routeLayer));
  if (waypoints.length > 1) {
    const line = L.polyline(waypoints, { color: "#5b7cfa", weight: 3, dashArray: "6 6" }).addTo(routeLayer);
    map.fitBounds(line.getBounds(), { padding: [30, 30] });
  }
}

map.on("click", (e) => {
  if ($("route").value !== "custom") return;
  custom.push([+e.latlng.lat.toFixed(4), +e.latlng.lng.toFixed(4)]);
  drawRoute(custom);
});

// ---------- form ----------
function fillRoutes() {
  const sel = $("route"), current = sel.value;
  sel.replaceChildren();
  for (const [id, r] of Object.entries(routes)) sel.add(new Option(routeName(id, r.name), id));
  sel.add(new Option(t("route_custom"), "custom"));
  if (current) sel.value = current;
}

async function loadRoutes() {
  showError("load-error", null);
  if (!API) return showError("load-error", new AppError("config_missing"));
  try {
    routes = await api("/routes");
  } catch (e) {
    return showError("load-error", asAppError(e), loadRoutes);
  }
  fillRoutes();
  onRouteChange();
  loadModel();
  loadTrack();
}

function onRouteChange() {
  const id = $("route").value;
  $("custom-hint").hidden = id !== "custom";
  drawRoute(id === "custom" ? custom : routes[id].waypoints);
}
$("route").onchange = onRouteChange;

$("clear-custom").onclick = () => {
  custom = [];
  drawRoute(custom);
};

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
  const id = $("route").value;
  if (id === "custom") {
    if (custom.length < 2) throw new AppError("err_points");
    return { waypoints: custom };
  }
  return { route_id: id };
}

async function check() {
  const btn = $("go");
  showError("form-error", null);
  btn.disabled = true;
  btn.textContent = t("going");
  try {
    const body = { ...routeBody(), speed_kmh: +$("speed").value || 60 };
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
    fogLayer.clearLayers();
    const err = asAppError(e);
    showError("form-error", err, ["err_points", "err_input", "err_late"].includes(err.key) ? null : check);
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
  const latlngs = result.points.map((p) => [p.lat, p.lon]);
  L.polyline(latlngs, { color: "#56657a", weight: 6, opacity: 0.6 }).addTo(routeLayer);
  result.points.forEach((p, idx) => {
    const k = Math.min(result.times.length - 1, k0 + Math.round(p.km / result.speed_kmh));
    const dense = result.dense[idx][k], fog = result.fog[idx][k];
    L.circleMarker([p.lat, p.lon], {
      radius: 7 + dense * 8, color: "#0b1320", weight: 1, fillColor: COLORS[level(dense, result.threshold)], fillOpacity: 0.95,
    })
      .bindPopup(t("popup", { km: Math.round(p.km), time: fmt(result.times[k]), dense: pct(dense), fog: pct(fog) }))
      .addTo(fogLayer);
  });
  map.fitBounds(L.latLngBounds(latlngs), { padding: [30, 30] });
  $("selected").textContent =
    t("selected", { time: fmt(d.time), risk: pct(d.risk), km: Math.round(d.worst_km), total: Math.round(result.distance_km) }) +
    (d.time === result.best.time ? ` · ${t("safest")}` : "");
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
  if (Object.keys(routes).length) fillRoutes();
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
