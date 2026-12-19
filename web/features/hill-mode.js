/* Hill Mode: black ice and snow on mountain roads (rule-based, not ML).
   On each forecast it asks POST /hill about the route's points, then shows
   advice + a departure strip in #plan-extras, ice/snow segments on the map,
   and a hands-free line + voice warning in #ride-extras. */
(() => {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/hill-mode.css?v=${new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v")}`;
  document.head.appendChild(css);

  const t = Kohra.t;
  const ICE = ["", "#a9cdee", "#4f8fd0", "#12447a"];
  const SNOW = "#ffffff";
  const QUICK = [
    { en: "Chandigarh → Manali", hi: "चंडीगढ़ → मनाली", from: ["Chandigarh", 30.7333, 76.7794], to: ["Manali", 32.2432, 77.1892] },
    { en: "Dehradun → Mussoorie", hi: "देहरादून → मसूरी", from: ["Dehradun", 30.3165, 78.0322], to: ["Mussoorie", 30.4598, 78.0644] },
    { en: "Jammu → Srinagar", hi: "जम्मू → श्रीनगर", from: ["Jammu", 32.7266, 74.857], to: ["Srinagar", 34.0837, 74.7973] },
  ];

  let hill = null;      // the /hill answer for the current forecast
  let forResult = null; // which forecast it belongs to
  let state = "idle";   // idle | loading | ready | failed
  let layer = null;
  const hhmm = (iso) => iso.slice(11, 16);

  // ---------- quick picks (beside the core ones, in our own node) ----------
  const quick = document.createElement("div");
  quick.className = "hm-quick";
  document.querySelector("#trip-form .quick")?.after(quick);
  function renderQuick() {
    const label = Object.assign(document.createElement("span"), { className: "hint", textContent: t("hm_quick") });
    quick.replaceChildren(label, ...QUICK.map((q) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: q[Kohra.state.lang] || q.en });
      b.onclick = () => {
        const trip = Kohra.state.trip;
        trip.from = { label: q.from[0], lat: q.from[1], lon: q.from[2] };
        trip.to = { label: q.to[0], lat: q.to[1], lon: q.to[2] };
        document.getElementById("from").value = q.from[0];
        document.getElementById("to").value = q.to[0];
        document.getElementById("form-error").hidden = true;
      };
      return b;
    }));
  }

  // ---------- panel ----------
  const box = document.getElementById("plan-extras");
  const el = document.createElement("section");
  el.className = "panel hm-panel";
  el.hidden = true;
  box.appendChild(el);
  // Collapsed by default (app.js Kohra.fold); the summary line is the advice, or the status line.
  Kohra.fold?.(el, "hill", () => el.querySelector(".hm-advice, .hint")?.textContent || "");

  const depIndex = () => {
    const r = Kohra.state.result, d = r?.departures?.[Kohra.state.selected];
    if (!hill?.departures || !d) return 0;
    return Math.max(0, hill.departures.findIndex((x) => x.time === d.time));
  };
  const lvlText = (lv, sn) => [t(`hm_lvl_${lv}`), sn ? `, ${t(`hm_snow_${sn}`)}` : ""];

  function render() {
    if (state === "idle") {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const h = document.createElement("h2");
    h.className = "panel-title";
    h.append(t("hm_title"), Object.assign(document.createElement("span"), { className: "hm-badge", textContent: t("hm_badge") }));
    if (state !== "ready" || !hill?.active) {
      const key = state === "loading" ? "hm_loading" : state === "failed" ? "hm_failed" : "hm_none";
      el.replaceChildren(h, Object.assign(document.createElement("p"), { className: "hint", textContent: t(key) }));
      if (state === "failed") el.appendChild(Kohra.retry(() => load(Kohra.state.result)));
      return;
    }
    const i = depIndex(), ref = hill.departures[i];
    const adv = document.createElement("p");
    adv.className = `hm-advice hm-l${Math.max(ref.ice, ref.snow ? 2 : 0)}`;
    // The server text is about leaving now; for another selected slot we build a short line here.
    adv.textContent = i === 0
      ? (Kohra.state.lang === "hi" ? hill.advice_hi : hill.advice)
      : `${t("hm_leave", { time: hhmm(ref.time) })}: ${lvlText(ref.ice, ref.snow).join("")}${ref.ice_km != null ? ` · km ${Math.round(ref.ice_km)}` : ""}`;

    const strip = document.createElement("div");
    strip.className = "hm-strip";
    hill.departures.forEach((d, k) => {
      const c = document.createElement("div");
      c.className = `hm-cell hm-l${d.ice}${k === i ? " hm-sel" : ""}${d.time === hill.best.time ? " hm-best" : ""}`;
      c.title = t("hm_cell", { time: hhmm(d.time), lvl: t(`hm_lvl_${d.ice}`), snow: d.snow ? `, ${t(`hm_snow_${d.snow}`)}` : "" });
      if (d.snow) c.appendChild(Object.assign(document.createElement("i"), { className: "hm-snow" }));
      strip.appendChild(c);
    });
    const axis = document.createElement("div");
    axis.className = "hm-axis";
    const deps = hill.departures;
    axis.append(...[0, Math.floor(deps.length / 2), deps.length - 1].map((k) => Object.assign(document.createElement("span"), { textContent: hhmm(deps[k].time) })));

    const legend = document.createElement("div");
    legend.className = "hm-legend";
    [["hm_lg_low", ICE[1]], ["hm_lg_med", ICE[2]], ["hm_lg_high", ICE[3]], ["hm_lg_snow", SNOW]].forEach(([k, c]) => {
      const s = document.createElement("span");
      s.append(Object.assign(document.createElement("i"), { style: `background:${c};border:1px solid #556` }), t(k));
      legend.appendChild(s);
    });

    el.replaceChildren(
      h, adv,
      Object.assign(document.createElement("h3"), { className: "sub-h", textContent: t("hm_times") }),
      strip, axis,
      Object.assign(document.createElement("p"), { className: "hint", textContent: t("hm_best", { time: hhmm(hill.best.time) }) + " · " + t("hm_elev", { m: hill.max_elevation }) }),
      legend,
      Object.assign(document.createElement("p"), { className: "hm-rules", textContent: t("hm_rules") }),
    );
    drawMap(i);
  }

  // ---------- map: blue = ice, white = snow, on top of the fog colours ----------
  function segments(k, minIce = 1) {
    /* Stretches along the route at departure index k: [{a, b, ice, snow}] in km. */
    const pts = hill?.points || [], out = [];
    pts.forEach((p, j) => {
      const ice = p.ice[k] || 0, snow = p.snow[k] || 0;
      if (ice < minIce && !snow) return;
      const a = j ? (pts[j - 1].km + p.km) / 2 : p.km, b = j < pts.length - 1 ? (p.km + pts[j + 1].km) / 2 : p.km;
      const last = out[out.length - 1];
      if (last && last.b === a && last.ice === ice && last.snow === snow) last.b = b;
      else out.push({ a, b, ice, snow, place: p.place });
    });
    return out;
  }

  function drawMap(k) {
    if (typeof map === "undefined" || typeof L === "undefined") return;
    layer?.remove();
    layer = L.layerGroup().addTo(map);
    const route = Kohra.state.result?.route;
    if (!route || !hill?.active) return;
    for (const s of segments(k)) {
      const line = window.RideCore ? RideCore.slice(route, s.a, Math.max(s.b, s.a + 0.3)) : null;
      if (!line) continue;
      if (s.snow) L.polyline(line, { color: "#556", weight: 13, opacity: 0.9, interactive: false }).addTo(layer);
      if (s.snow) L.polyline(line, { color: SNOW, weight: 9, opacity: 1, interactive: false }).addTo(layer);
      if (s.ice) L.polyline(line, { color: ICE[s.ice], weight: s.snow ? 4 : 8, opacity: 0.95, dashArray: s.snow ? "6 6" : null, interactive: false }).addTo(layer);
    }
    hill.points.filter((p) => p.hill).forEach((p) => {
      const [lv, sn] = [p.ice[k] || 0, p.snow[k] || 0];
      if (!lv && !sn) return;
      L.circleMarker([p.lat, p.lon], { radius: 5, color: "#12447a", weight: 1.5, fillColor: lv ? ICE[lv] : SNOW, fillOpacity: 1 })
        .bindPopup(t("hm_popup", { km: Math.round(p.km), elev: p.elevation ?? "–", lvl: t(`hm_lvl_${lv}`), snow: sn ? `, ${t(`hm_snow_${sn}`)}` : "", place: p.place ? ` · ${p.place}` : "" }))
        .addTo(layer);
    });
  }

  // ---------- data ----------
  async function load(result) {
    forResult = result;
    hill = null;
    layer?.remove();
    if (!result?.points?.length || !result.times?.length) { state = "idle"; return render(); }
    state = "loading";
    render();
    try {
      const pts = result.points.map((p) => ({ lat: p.lat, lon: p.lon, km: p.km, eta_h: p.eta_h ?? p.km / (result.speed_kmh || 60) }));
      const out = await Kohra.api("/hill", { points: pts, start: result.times[0] });
      if (forResult !== result) return; // a newer forecast came in meanwhile
      hill = out;
      state = "ready";
    } catch (e) {
      if (forResult !== result) return;
      console.error("hill-mode", e);
      state = "failed";
    }
    render();
  }

  // Re-draw when the user picks another departure in the core timeline.
  document.getElementById("timeline")?.addEventListener("click", () => setTimeout(render, 0));

  // ---------- Ride Mode: hands-free line + voice ----------
  const rideBox = document.getElementById("ride-extras");
  const rideEl = document.createElement("div");
  rideEl.className = "hm-ride";
  rideEl.hidden = true;
  rideBox?.appendChild(rideEl);
  let ride = null; // { zones, said:Set, k }

  function speak(text) {
    if (document.getElementById("ride-mute")?.getAttribute("aria-pressed") === "true") return;
    Kohra.speak(text, { priority: "warning", tag: "hill" });
  }

  function rideText(km) {
    if (!ride) return;
    ride.km = km;
    const next = ride.zones.find((z) => z.b >= km);
    rideEl.hidden = false;
    rideEl.classList.toggle("hm-ok", !next);
    rideEl.textContent = !next ? t("hm_ride_clear")
      : next.ice >= 2 ? t("hm_ride_ice", { km: Math.round(next.a) }) : t("hm_ride_snow", { km: Math.round(next.a) });
  }

  Kohra.on("ride:start", ({ sim, result }) => {
    rideEl.hidden = true;
    if (!hill?.active || forResult !== result) { ride = null; return; }
    let k = 0;
    if (sim) k = depIndex();
    else {
      const nowHour = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 13);
      k = Math.max(0, hill.departures.findIndex((d) => d.time.slice(0, 13) === nowHour));
    }
    // Warn for medium/high ice and for snow; low ice stays on the map only.
    ride = { k, said: new Set(), zones: segments(k, 2).filter((z) => z.ice >= 2 || z.snow) };
    if (!ride.zones.length) { ride = null; return; }
    rideText(0);
  });
  Kohra.on("ride:position", ({ km }) => {
    if (!ride || km == null) return;
    rideText(km);
    for (const z of ride.zones) {
      const key = `${z.a}`;
      if (!ride.said.has(key) && z.a - km <= 2 && z.b >= km) {
        ride.said.add(key);
        speak(t(z.ice >= 2 ? "hm_v_ice" : "hm_v_snow"));
      }
    }
  });
  Kohra.on("ride:end", () => { ride = null; rideEl.hidden = true; });

  Kohra.on("forecast", load);
  Kohra.on("lang", () => { renderQuick(); render(); if (ride) rideText(ride.km || 0); });
  renderQuick();
  render();
})();
