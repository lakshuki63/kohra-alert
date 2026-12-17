"use strict";

const API = (window.KOHRA_API || "").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);
const COLORS = { low: "#3fb68b", moderate: "#e8c547", high: "#f08a3c", severe: "#e5484d" };

// Same multiples of the alert threshold as risk_level() in src/kohra/route.py.
const level = (p, thr) => (p >= 2 * thr ? "severe" : p >= thr ? "high" : p >= 0.4 * thr ? "moderate" : "low");
const pct = (p) => `${Math.round(p * 100)}%`;
const fmt = (iso) =>
  new Date(iso).toLocaleString("en-IN", { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });

async function api(path, body) {
  const res = await fetch(API + path, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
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

function drawRoute(waypoints) {
  routeLayer.clearLayers();
  fogLayer.clearLayers();
  if (waypoints.length === 0) return;
  waypoints.forEach((w) => L.circleMarker(w, { radius: 4, color: "#9fb3c8", weight: 2 }).addTo(routeLayer));
  if (waypoints.length > 1) {
    const line = L.polyline(waypoints, { color: "#9fb3c8", weight: 3, dashArray: "6 6" }).addTo(routeLayer);
    map.fitBounds(line.getBounds(), { padding: [30, 30] });
  }
}

map.on("click", (e) => {
  if ($("route").value !== "custom") return;
  custom.push([+e.latlng.lat.toFixed(4), +e.latlng.lng.toFixed(4)]);
  drawRoute(custom);
});

// ---------- form ----------
async function init() {
  if (!API) {
    $("config-warning").hidden = false;
    return;
  }
  try {
    routes = await api("/routes");
  } catch (e) {
    $("config-warning").textContent = `Could not reach the API: ${e.message}`;
    $("config-warning").hidden = false;
    return;
  }
  const sel = $("route");
  for (const [id, r] of Object.entries(routes)) sel.add(new Option(r.name, id));
  sel.add(new Option("✎ Draw my own route on the map", "custom"));
  sel.onchange = onRouteChange;
  onRouteChange();
  loadMetrics();
}

function onRouteChange() {
  const id = $("route").value;
  $("custom-hint").hidden = id !== "custom";
  drawRoute(id === "custom" ? custom : routes[id].waypoints);
}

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
    if (custom.length < 2) throw new Error("Click at least two points on the map for your route.");
    return { waypoints: custom };
  }
  return { route_id: id };
}

$("go").onclick = async () => {
  const btn = $("go");
  try {
    const body = { ...routeBody(), speed_kmh: +$("speed").value || 60 };
    if ($("sleep").value !== "") body.sleep_hours = +$("sleep").value;
    if ($("leave-mode").value === "at") body.depart_at = $("leave-at").value;
    btn.disabled = true;
    btn.textContent = "Reading the fog…";
    result = await api("/forecast", body);
    render();
  } catch (e) {
    alert(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Check fog on my route";
  }
};

// ---------- results ----------
function render() {
  $("result").hidden = false;
  const ref = result.planned || result.departures[0];
  const adv = $("advice");
  adv.textContent = result.advice;
  adv.className = `advice ${ref ? ref.level : "low"}`;

  const r = result.readiness;
  $("tired").hidden = !r.tired;
  if (r.tired) $("tired").textContent = `⌚ ${r.sleep_hours} h sleep: alert threshold lowered from ${pct(result.threshold / r.factor)} to ${pct(result.threshold)}.`;

  drawTimeline();
  const pick = result.departures.indexOf(result.planned || result.best);
  selectDeparture(Math.max(0, pick));
  $("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function drawTimeline() {
  const deps = result.departures;
  const W = 640, H = 170, pad = 24, bw = (W - pad * 2) / deps.length;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Dense-fog risk by departure hour");

  // Scale to the data so small risks stay readable; the dashed line is the alert threshold.
  const top = Math.min(1, Math.max(0.25, result.threshold * 1.3, ...deps.map((d) => d.risk * 1.15)));
  const y = (p) => H - pad - (p / top) * (H - pad * 2);
  const thrY = y(result.threshold);
  for (const v of [0, top / 2, top]) {
    const t = document.createElementNS(ns, "text");
    Object.entries({ x: 2, y: y(v) + 3, class: "axis" }).forEach(([k, val]) => t.setAttribute(k, val));
    t.textContent = pct(v);
    svg.appendChild(t);
  }
  const thr = document.createElementNS(ns, "line");
  Object.entries({ x1: pad, x2: W - pad, y1: thrY, y2: thrY, class: "thr" }).forEach(([k, v]) => thr.setAttribute(k, v));
  svg.appendChild(thr);

  deps.forEach((d, i) => {
    const h = Math.max(3, H - pad - y(d.risk));
    const g = document.createElementNS(ns, "g");
    g.setAttribute("class", "bar");
    g.dataset.i = i;
    const rect = document.createElementNS(ns, "rect");
    Object.entries({ x: pad + i * bw + 2, y: H - pad - h, width: bw - 4, height: h, rx: 3, fill: COLORS[d.level] })
      .forEach(([k, v]) => rect.setAttribute(k, v));
    const title = document.createElementNS(ns, "title");
    title.textContent = `Leave ${fmt(d.time)}: ${pct(d.risk)} dense-fog risk`;
    rect.appendChild(title);
    g.appendChild(rect);
    if (i % 3 === 0) {
      const t = document.createElementNS(ns, "text");
      Object.entries({ x: pad + i * bw + bw / 2, y: H - 6, class: "tick" }).forEach(([k, v]) => t.setAttribute(k, v));
      t.textContent = new Date(d.time).getHours().toString().padStart(2, "0") + ":00";
      g.appendChild(t);
    }
    if (d === result.best) {
      const s = document.createElementNS(ns, "text");
      Object.entries({ x: pad + i * bw + bw / 2, y: H - pad - h - 6, class: "star" }).forEach(([k, v]) => s.setAttribute(k, v));
      s.textContent = "★";
      g.appendChild(s);
    }
    g.onclick = () => selectDeparture(i);
    svg.appendChild(g);
  });
  $("timeline").replaceChildren(svg);
}

function selectDeparture(i) {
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
      .bindPopup(`<b>km ${Math.round(p.km)}</b><br>Arrive ${fmt(result.times[k])}<br>Dense fog (&lt;200 m): <b>${pct(dense)}</b><br>Any fog (&lt;1 km): ${pct(fog)}`)
      .addTo(fogLayer);
  });
  map.fitBounds(L.latLngBounds(latlngs), { padding: [30, 30] });
  $("selected").textContent =
    `Leaving ${fmt(d.time)} → worst ${pct(d.risk)} near km ${Math.round(d.worst_km)} of ${Math.round(result.distance_km)} km` +
    (d === result.best ? " · ★ safest slot" : "");
}

// ---------- alerts ----------
$("subscribe").onclick = async () => {
  const st = $("sub-status");
  try {
    const body = { ...routeBody(), email: $("email").value.trim(), depart_time: $("depart-time").value };
    if ($("sleep").value !== "") body.sleep_hours = +$("sleep").value;
    st.textContent = "Subscribing…";
    const r = await api("/subscribe", body);
    st.textContent = `✓ ${r.status}`;
  } catch (e) {
    st.textContent = `✗ ${e.message}`;
  }
};

// ---------- model card ----------
function drawBacktest(bt) {
  const f2 = (v) => v.toFixed(2);
  Charts.columns($("backtest-chart"), {
    title: "Every winter, predicted by a model that never saw it (dense fog)",
    valueName: "PR-AUC",
    refName: "Chance level",
    items: bt.winters.map((w) => ({
      label: w.label, value: w.dense.pr_auc, ref: w.dense.base_rate,
      tip: `${w.label}: PR-AUC ${f2(w.dense.pr_auc)}, chance ${f2(w.dense.base_rate)} · recall ${pct(w.dense.recall)}, precision ${pct(w.dense.precision)}`,
    })),
    tableText: "Show as a table",
    head: ["Winter", "Airports", "PR-AUC", "Chance", "Recall", "Precision"],
    rows: bt.winters.map((w) => [w.label, w.stations, f2(w.dense.pr_auc), f2(w.dense.base_rate), pct(w.dense.recall), pct(w.dense.precision)]),
  });
}

async function loadMetrics() {
  try {
    const m = await api("/model");
    const dn = m.metrics.dense, fg = m.metrics.fog, data = m.metrics.data;
    if (!dn) return;
    const card = (label, value, sub) => `<div class="metric"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;
    $("metrics").innerHTML =
      card("Dense-fog recall", pct(dn.recall), `rule of thumb: ${pct(dn.baseline_rule.recall)}`) +
      card("Dense-fog precision", pct(dn.precision), `rule of thumb: ${pct(dn.baseline_rule.precision)}`) +
      card("PR-AUC (dense)", dn.pr_auc.toFixed(2), `chance level: ${dn.base_rate.toFixed(2)}`) +
      card("PR-AUC (any fog)", fg.pr_auc.toFixed(2), `chance level: ${fg.base_rate.toFixed(2)}`) +
      `<p class="hint">Tested on winters ${data.seasons[1] - 2}–${data.seasons[1]} the model never saw · ${data.stations.length} airports · ` +
      `${(data.rows_train + data.rows_val + data.rows_test).toLocaleString("en-IN")} labelled hours · top signals: ${dn.top_features.slice(0, 4).join(", ")}</p>`;
    if (m.backtest) drawBacktest(m.backtest);
  } catch (_) {
    /* model card is optional */
  }
}

init();
