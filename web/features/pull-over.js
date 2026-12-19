"use strict";
/* Pull-over plan: when the selected departure meets fog under 200 m, name 1-3 safe places to
   wait BEFORE that stretch (fuel station, dhaba, toll plaza) and the hour the fog should clear
   there (a forecast, not a promise). Plan tab: a block under the verdict plus map markers.
   Ride Mode: one spoken line 10 km before the stop, and a hands-free status line. */
(() => {
  const t = Kohra.t;
  const SAY_BEFORE_KM = 10;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/pull-over.css?v=${v}`;
  document.head.appendChild(css);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const hhmm = (iso) => (iso ? iso.slice(11, 16) : "");
  const waitText = (min) => {
    if (min == null) return "";
    const h = Math.floor(min / 60), m = min % 60;
    return h ? t("po_wait_hm", { h, m: String(m).padStart(2, "0") }) : t("po_wait_m", { m });
  };

  let plan = null;      // last /pullover answer
  let status = "idle";  // idle | loading | error | ready | clear
  let stamp = "";       // which forecast + departure the plan belongs to

  const box = el("section", "po");
  box.hidden = true;
  box.setAttribute("aria-live", "polite");
  const anchor = document.getElementById("verdict");
  if (anchor) anchor.after(box);
  else document.getElementById("plan-extras")?.appendChild(box);

  const rideLine = el("p", "po-ride ride-status");
  rideLine.hidden = true;
  document.getElementById("ride-extras")?.appendChild(rideLine);

  const marks = typeof L !== "undefined" && typeof map !== "undefined" ? L.layerGroup().addTo(map) : null;

  const departureAt = (i = Kohra.state.selected) => Kohra.state.result?.departures?.[i];
  const foggy = (d) => d && d.band != null && d.band <= 1;

  function body(time) {
    const tr = Kohra.state.trip, r = Kohra.state.result;
    if (!tr?.from || !tr?.to || !r) return null;
    return { origin: [tr.from.lat, tr.from.lon], destination: [tr.to.lat, tr.to.lon], vehicle: r.vehicle, depart_at: time };
  }

  async function load(d = departureAt()) {
    const r = Kohra.state.result;
    if (!r || !d) { plan = null; status = "idle"; stamp = ""; render(); return; }
    const key = `${r.generated_at}|${r.distance_km}|${d.time}`;
    if (key === stamp) return;
    stamp = key;
    if (!foggy(d)) { plan = null; status = "clear"; render(); return; }
    const b = body(d.time);
    if (!b) { plan = null; status = "idle"; render(); return; }
    status = "loading";
    render();
    try {
      const out = await Kohra.api("/pullover", b);
      if (key !== stamp) return; // a newer departure replaced this one
      show(out);
    } catch (e) {
      if (key !== stamp) return;
      console.error("pull-over failed", e);
      plan = null;
      status = "error";
      render();
    }
  }

  /* Also used by the copilot's find_safe_stop tool (event "pullover:plan"). */
  function show(out) {
    plan = out;
    status = out && out.fog ? "ready" : "clear";
    said = false;
    render();
  }

  const kindName = (k) => t(`po_kind_${k}`);

  function headline(p) {
    const s = p.stops[0];
    if (p.wait_at_start) return p.clear ? t("po_start", { time: hhmm(p.clear) }) : t("po_start_long", { end: hhmm(p.forecast_end) });
    if (!s) return t("po_none", { km: p.fog.from_km });
    return p.clear ? t("po_stop", { name: s.name, km: Math.round(s.km), time: hhmm(p.clear) })
      : t("po_stop_long", { name: s.name, km: Math.round(s.km), end: hhmm(p.forecast_end) });
  }

  function render() {
    box.hidden = !(status === "loading" || status === "error" || status === "ready");
    box.replaceChildren();
    drawMarks();
    updateRide(lastKm);
    if (box.hidden) return;
    box.appendChild(el("h3", "po-h", t("po_title")));
    if (status === "loading") { box.appendChild(el("p", "po-muted", t("po_loading"))); return; }
    if (status === "error") { box.append(el("p", "po-muted", t("po_error")), Kohra.retry(() => { stamp = ""; return load(); })); return; }
    const p = plan;
    box.appendChild(el("p", "po-main", headline(p)));
    const why = t("po_fog", { from: p.fog.from_km, to: p.fog.to_km, time: hhmm(p.fog.arrive) });
    const s = p.stops[0];
    box.appendChild(el("p", "po-line", s && s.wait_min ? `${why} ${waitText(s.wait_min)}` : why));
    if (p.stops.length) {
      const ul = el("ul", "po-list");
      p.stops.forEach((st, i) => {
        const li = el("li");
        li.append(el("b", null, st.name), el("span", "po-kind", kindName(st.kind)),
          el("span", "po-km mono", t("po_at", { km: Math.round(st.km), time: hhmm(st.arrive) })));
        if (i === 0) li.classList.add("first");
        ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    box.appendChild(el("p", "po-muted", t("po_honest")));
    if (p.stops_error) box.appendChild(el("p", "po-muted", t("po_search_fail")));
  }

  function drawMarks() {
    if (!marks) return;
    marks.clearLayers();
    if (status !== "ready" || !plan?.stops?.length) return;
    plan.stops.forEach((s, i) => {
      L.circleMarker([s.lat, s.lon], { radius: i ? 6 : 8, color: "#15171a", weight: 2, fillColor: "#1f7a4d", fillOpacity: 1 })
        .bindTooltip(el("span", null, `${s.name} · km ${Math.round(s.km)}`)) // third-party names: text, never HTML
        .addTo(marks);
    });
  }

  // ---------- ride mode ----------
  let said = false, lastKm = 0;
  const muted = () => document.getElementById("ride-mute")?.getAttribute("aria-pressed") === "true";
  function updateRide(km) {
    lastKm = km;
    const s = plan?.stops?.[0];
    if (!Kohra.state.riding || status !== "ready" || !s || s.km <= km) { rideLine.hidden = true; return; }
    rideLine.hidden = false;
    rideLine.textContent = t("po_ride", { name: s.name, d: Math.max(0, Math.round(s.km - km)), time: hhmm(plan.clear) || "?" });
  }
  Kohra.on("ride:start", ({ sim }) => {
    said = false;
    accepted = false;
    lastKm = 0;
    // A real ride leaves now: plan for that hour if the selected bar was a later one.
    const d = sim ? departureAt() : departureAt(0);
    if (d) load(d);
    updateRide(0);
  });
  // copilot-ride offers a stop before every dense zone and asks first: then this plan's voice line
  // would name a second, different stop (live, 19 Dec). It stays on screen until a stop is accepted.
  const coRide = () => (window.KOHRA_FEATURES || []).includes("copilot-ride");
  let accepted = false;
  Kohra.on("copilot:waypoint", () => { accepted = true; rideLine.hidden = true; });
  Kohra.on("ride:position", (p) => {
    const s = plan?.stops?.[0];
    if (status === "ready" && s && !said && !coRide()) {
      const ahead = s.km - p.km;
      if (ahead > 0 && ahead <= SAY_BEFORE_KM) {
        said = true;
        const text = plan.clear
          ? t("v_po_stop", { d: Math.max(1, Math.round(ahead)), name: s.name, time: hhmm(plan.clear) })
          : t("v_po_stop_long", { d: Math.max(1, Math.round(ahead)), name: s.name });
        if (!muted()) Kohra.speak(text, { priority: "warning", tag: "pullover" });
        Kohra.emit("ride:warning", { kind: "pullover", zone: { stop: true, band: plan.fog.band }, km: ahead });
      }
    }
    if (accepted) { rideLine.hidden = true; return; }
    updateRide(p.km);
  });
  Kohra.on("ride:end", () => { rideLine.hidden = true; Kohra.speech?.cancel("pullover"); });

  // ---------- wiring ----------
  Kohra.on("forecast", () => load());
  Kohra.on("departure", ({ index }) => { if (!Kohra.state.riding) load(departureAt(index)); });
  Kohra.on("pullover:plan", show);
  Kohra.on("lang", render);
  Kohra.pullover = { get plan() { return status === "ready" ? plan : null; } };
  render();
})();
