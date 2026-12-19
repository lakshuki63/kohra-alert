"use strict";
/* Rider Guard: cold (wind chill at riding speed), warm-up stops and smog for the selected
   departure. Plan tab: a panel under the alerts form and markers on the map. Ride Mode: a
   hands-free line plus spoken "Chai break in 3 km at ..." (no taps while moving). */
(() => {
  const t = Kohra.t;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/rider-guard.css?v=${new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v")}`;
  document.head.appendChild(css);
  const planBox = document.getElementById("plan-extras");
  const rideBox = document.getElementById("ride-extras");
  const GEAR = {
    bike: ["g_bike_gloves", "g_bike_visor", "g_bike_jacket", "g_bike_lights", "g_bike_battery"],
    car: ["g_car_fog", "g_car_demist", "g_car_triangle", "g_car_battery"],
    truck: ["g_truck_fog", "g_truck_hazard", "g_truck_demist", "g_truck_battery"],
  };
  const SMOG_GEAR = { bike: "g_bike_n95", car: "g_car_n95", truck: "g_truck_n95" };
  const AQ_KEY = { poor: "rg_aq_poor", very_poor: "rg_aq_very_poor", severe: "rg_aq_severe" };
  const AQ_VOICE = { en: { poor: "Poor", very_poor: "Very poor", severe: "Severe" }, hi: { poor: "खराब", very_poor: "बहुत खराब", severe: "गंभीर" } };
  const NUMB_C = 5;

  let data = null; // last /rider-guard answer
  let status = "idle"; // idle | loading | error | ready
  let stamp = ""; // which result + departure the data belongs to
  let ev = false;
  try { ev = localStorage.getItem("kohra-rg-ev") === "1"; } catch (_) { /* storage blocked */ }
  const marks = typeof L !== "undefined" && typeof map !== "undefined" ? L.layerGroup().addTo(map) : null;

  const panel = document.createElement("section");
  panel.className = "panel rg-panel";
  panel.hidden = true;
  planBox.appendChild(panel);
  // Collapsed by default (app.js Kohra.fold); the summary line is the first finding, or the status.
  Kohra.fold?.(panel, "guard", () => panel.querySelector(".rg-line, .hint")?.textContent || "");
  const ride = document.createElement("p");
  ride.className = "rg-ride ride-status";
  ride.hidden = true;
  rideBox.appendChild(ride);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const hhmm = (h) => {
    const m = Math.round(h * 60);
    return m < 60 ? `${m} ${Kohra.state.lang === "hi" ? "मिनट" : "min"}` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  };
  const vehicle = () => Kohra.state.result?.vehicle || "car";
  const departure = () => Kohra.state.result?.departures?.[Kohra.state.selected]?.time;
  const foggy = () => (Kohra.state.result?.departures?.[Kohra.state.selected]?.band ?? 4) < 4;

  // ---------- data ----------
  async function load() {
    const r = Kohra.state.result;
    const dep = departure();
    if (!r || !dep) return;
    const key = `${r.generated_at}|${r.points.length}|${dep}`;
    if (key === stamp) return;
    stamp = key;
    status = "loading";
    render();
    try {
      const out = await Kohra.api("/rider-guard", {
        points: r.points.map((p) => ({ lat: p.lat, lon: p.lon, km: p.km, eta_h: p.eta_h })),
        depart: dep,
        vehicle: r.vehicle,
      });
      if (key !== stamp) return; // a newer request replaced this one
      data = out;
      status = "ready";
      announced.clear();
      startSaid = false;
    } catch (e) {
      if (key !== stamp) return;
      console.error("rider-guard failed", e);
      data = null;
      status = "error";
    }
    render();
    drawMarks();
  }

  // ---------- plan tab ----------
  function summary() {
    const box = el("div", "rg-lines");
    const d = data;
    const c = d.cold.coldest;
    if (c) {
      const text = d.open_air && c.ride_kmh != null && c.feels_c < c.temp_c
        ? t("rg_feels", { feels: c.feels_c, speed: c.ride_kmh, air: c.temp_c, km: Math.round(c.km) })
        : t("rg_feels_car", { air: c.temp_c, km: Math.round(c.km) });
      box.appendChild(el("p", "rg-line rg-big", text));
    }
    if (d.cold.numb) {
      const n = d.cold.numb;
      box.appendChild(el("p", "rg-line rg-warn", t("rg_numb", { c: NUMB_C, min: n.minutes, from: Math.round(n.from_km), to: Math.round(n.to_km) })));
    } else if (d.open_air) {
      box.appendChild(el("p", "rg-line", t("rg_cold_ok")));
    }
    if (d.smog == null) box.appendChild(el("p", "rg-line rg-muted", t("rg_smog_none")));
    else if (!d.smog.length) box.appendChild(el("p", "rg-line", t("rg_smog_ok")));
    else {
      for (const s of d.smog) {
        box.appendChild(el("p", "rg-line rg-warn", t(d.open_air ? "rg_smog" : "rg_smog_car", { band: t(AQ_KEY[s.band] || "rg_aq_poor"), km: s.km, from: Math.round(s.from_km), to: Math.round(s.to_km), pm: s.pm25_max })));
      }
    }
    return box;
  }

  function stopsBlock() {
    const d = data;
    if (!d.open_air) return null;
    const box = el("div", "rg-block");
    box.appendChild(el("h3", "rg-h", t("rg_stops_h")));
    if (d.stops.length) {
      box.appendChild(el("p", "rg-line rg-muted", t("rg_stops_why", { c: d.constants.warmup_c, min: d.constants.every_min })));
      const ul = el("ul", "rg-list");
      for (const s of d.stops) {
        const li = el("li", null, t("rg_stop_line", { km: Math.round(s.km), t: hhmm(s.eta_h), name: s.name }));
        li.appendChild(el("span", `rg-kind rg-kind-${s.kind}`, t(`rg_kind_${s.kind}`)));
        ul.appendChild(li);
      }
      box.appendChild(ul);
    } else {
      box.appendChild(el("p", "rg-line", t(d.stops_error ? "rg_stops_fail" : "rg_stops_none")));
    }
    return box;
  }

  function gearBlock() {
    const v = vehicle();
    const box = el("div", "rg-block");
    box.appendChild(el("h3", "rg-h", t("rg_gear_h")));
    const keys = [...GEAR[v]];
    if (data?.smog?.length) keys.push(SMOG_GEAR[v]);
    if (v === "bike" && ev) keys.push("g_ev_charge");
    const ul = el("ul", "rg-list rg-gear");
    keys.forEach((k, i) => {
      const li = el("li");
      const lab = el("label");
      const cb = el("input");
      cb.type = "checkbox";
      cb.id = `rg-g${i}`;
      lab.append(cb, document.createTextNode(" " + t(k)));
      li.appendChild(lab);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    if (v === "bike") {
      const lab = el("label", "rg-ev");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = ev;
      cb.onchange = () => {
        ev = cb.checked;
        try { localStorage.setItem("kohra-rg-ev", ev ? "1" : "0"); } catch (_) { /* ignore */ }
        render();
      };
      lab.append(cb, document.createTextNode(" " + t("rg_ev")));
      box.appendChild(lab);
      if (ev && data?.min_temp_c != null && data.min_temp_c < 10) {
        box.appendChild(el("p", "rg-line rg-warn", t("rg_ev_cold")));
        box.appendChild(el("p", "rg-line rg-muted", t("rg_ev_src")));
      }
    }
    return box;
  }

  function render() {
    const r = Kohra.state.result;
    panel.hidden = !r;
    if (!r) return;
    panel.replaceChildren(el("h2", "panel-title", t("rg_title")), el("p", "hint", t("rg_sub")));
    if (status === "loading") panel.appendChild(el("p", "rg-line rg-muted", t("rg_loading")));
    if (status === "error") panel.append(el("p", "rg-line rg-warn", t("rg_error")), Kohra.retry(() => { stamp = ""; return load(); }));
    if (status === "ready" && data) {
      panel.appendChild(summary());
      const s = stopsBlock();
      if (s) panel.appendChild(s);
    }
    panel.appendChild(gearBlock());
    if (status === "ready") panel.appendChild(el("p", "rg-line rg-muted rg-src", t("rg_aqi_src")));
    updateRide(lastKm);
  }

  function drawMarks() {
    if (!marks) return;
    marks.clearLayers();
    if (!data || !data.stops.length) return;
    for (const s of data.stops) {
      L.circleMarker([s.lat, s.lon], { radius: 7, color: "#15171a", weight: 2, fillColor: "#e8a33d", fillOpacity: 1 })
        .bindTooltip(Object.assign(document.createElement("span"), { textContent: `${s.name} (km ${Math.round(s.km)})` })) // place names are third-party text, never HTML
        .addTo(marks);
    }
  }

  // ---------- ride mode ----------
  const announced = new Set();
  let startSaid = false;
  let lastKm = 0;
  const muted = () => document.getElementById("ride-mute")?.getAttribute("aria-pressed") === "true";
  function say(text) {
    if (muted()) return;
    Kohra.speak(text, { priority: "warning", tag: "guard" }); // Ride Mode's simulation waits while speech is playing
  }
  const nextStop = (km) => data?.stops.find((s) => s.km > km + 0.1);
  function updateRide(km) {
    lastKm = km;
    if (!Kohra.state.riding || !data || !data.open_air || !data.stops.length) {
      ride.hidden = true;
      return;
    }
    const s = nextStop(km);
    ride.hidden = false;
    ride.textContent = s ? t("rg_next", { name: s.name, d: Math.max(0, Math.round(s.km - km)) }) : t("rg_none_left");
  }

  Kohra.on("ride:start", () => {
    lastKm = 0;
    announced.clear();
    startSaid = false;
    if (status === "idle" || status === "error") { stamp = ""; load(); }
    updateRide(0);
  });
  Kohra.on("ride:position", (p) => {
    if (!data) return;
    if (!startSaid) {
      startSaid = true;
      const n = data.cold.numb;
      if (data.open_air && n) say(t("v_rg_cold", { c: Math.round(data.cold.coldest?.feels_c ?? NUMB_C) }));
      const s = data.smog && data.smog[0];
      if (s) say(t(data.open_air ? "v_rg_smog" : "v_rg_smog_car", { band: AQ_VOICE[Kohra.state.lang][s.band] || AQ_VOICE.en.poor, km: s.km }));
    }
    for (const s of data.stops) {
      const ahead = s.km - p.km;
      if (!announced.has(s.km) && ahead > 0 && ahead <= 3) {
        announced.add(s.km);
        say(t("v_rg_chai", { d: Math.max(1, Math.round(ahead)), name: s.name }));
      }
    }
    updateRide(p.km);
  });
  Kohra.on("ride:end", () => { ride.hidden = true; });

  // ---------- wiring ----------
  Kohra.on("forecast", () => { load(); render(); });
  Kohra.on("lang", render);
  Kohra.on("view", () => { if (Kohra.state.view === "plan") load(); });
  // The timeline has no event: notice a changed departure and reload for it.
  setInterval(() => { if (Kohra.state.result && !Kohra.state.riding) load(); }, 1000);
  render();
})();
