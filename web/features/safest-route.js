"use strict";
/* Safest-route choice (feature safest-route). After a routed forecast, POST /routes/compare scores
   the 2-3 road routes Amazon Location gives (CalculateRoutes MaxAlternatives) for the selected
   departure: dense fog met on the way, worst band, drive time with the fog slowdown. Cards with a
   star on the safest, the other roads drawn dashed on the map; "Use this road" runs the usual
   forecast and ride flow on it (Kohra.setRoute). The co-pilot's compare_routes answer shows here too. */
(() => {
  const t = Kohra.t;
  const mount = document.getElementById("plan-extras");
  if (!mount) return;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/safest-route.css?v=${v}`;
  document.head.appendChild(css);

  const panel = document.createElement("section");
  panel.className = "panel sr";
  panel.hidden = true;
  panel.innerHTML = `<h2 class="panel-title sr-title"></h2><p class="hint sr-sub"></p><div class="sr-cards"></div><p class="hint sr-status" role="status"></p>`;
  mount.prepend(panel);
  const $ = (q) => panel.querySelector(q);
  const COLORS = ["#2c6fbb", "#8a5cc2", "#c2741f"];

  let data = null, key = null, layer = null, seq = 0;

  const label = (r) => (Kohra.state.lang === "hi" ? r.label_hi || r.label : r.label) || t("sr_route", { n: r.route + 1 });
  const hm = (min) => t("sr_time", { h: Math.floor(min / 60), m: String(min % 60).padStart(2, "0") });
  const when = (iso) => (typeof fmt === "function" ? fmt(iso) : iso.slice(11, 16));

  function draw() {
    const map = Kohra.map?.();
    layer?.remove();
    if (!map || !data || !window.L) return;
    layer = L.layerGroup().addTo(map);
    const cur = Kohra.state.result?.route_alt || 0;
    data.routes.forEach((r, i) => {
      if (r.route === cur) return; // the shown road is the app's own coloured line
      L.polyline(r.path, { color: COLORS[i % 3], weight: 4, opacity: 0.75, dashArray: "8 8" })
        .bindTooltip(label(r)).addTo(layer);
    });
  }

  function render() {
    $(".sr-title").textContent = t("sr_title");
    if (!data) return;
    $(".sr-sub").textContent = t("sr_sub", { time: when(data.depart) });
    const cur = Kohra.state.result?.route_alt || 0;
    const cards = $(".sr-cards");
    cards.replaceChildren();
    if (data.routes.length < 2) { $(".sr-status").textContent = t("sr_one"); return; }
    $(".sr-status").textContent = "";
    data.routes.forEach((r, i) => {
      const c = document.createElement("div");
      c.className = `sr-card${r.safest ? " safest" : ""}${r.route === cur ? " current" : ""}`;
      c.style.borderLeftColor = COLORS[i % 3];
      const name = label(r);
      const fog = r.fog_km ? t("sr_fog", { km: r.fog_km }) : t("sr_no_fog");
      c.innerHTML = `<div class="sr-head"><b class="sr-name"></b><span class="sr-star"></span></div>
        <div class="sr-facts"><span class="sr-fog"></span><span>${Math.round(r.distance_km)} km</span><span>${hm(r.fog_min)}</span></div>`;
      c.querySelector(".sr-name").textContent = name;
      c.querySelector(".sr-star").textContent = r.safest ? t("sr_safest") : data.similar && r.fastest ? t("sr_fastest") : "";
      c.querySelector(".sr-fog").textContent = fog;
      if (r.route === cur) {
        const s = document.createElement("span");
        s.className = "sr-showing";
        s.textContent = t("sr_showing");
        c.appendChild(s);
      } else {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn secondary sr-pick";
        b.textContent = t("sr_pick");
        b.onclick = () => Kohra.setRoute(r.route);
        c.appendChild(b);
      }
      cards.appendChild(c);
    });
    // no star unless one road is clearly better (15 % fewer fog km, or a better worst band)
    $(".sr-status").textContent = data.similar ? t(data.routes.every((r) => !r.fog_km) ? "sr_no_fog_all" : "sr_similar") : "";
    draw();
  }

  async function load() {
    const r = Kohra.state.result;
    if (!r?.routed) { panel.hidden = true; layer?.remove(); return; }
    let body;
    try { body = Kohra.routeBody(); } catch (_) { return; }
    delete body.route;
    const dep = r.departures?.[Kohra.state.selected]?.time;
    if (dep) body.depart_at = dep;
    const k = JSON.stringify(body);
    panel.hidden = false;
    if (k === key && data) { render(); return; }
    key = k;
    // Check already compared the roads for this trip and departure (app.js forecastRecommended)
    const pre = Kohra.compared;
    if (pre && pre.key === JSON.stringify([body.origin, body.destination, body.vehicle, Kohra.state.replay || null]) && pre.data.depart === dep) {
      data = pre.data;
      render();
      return;
    }
    const my = ++seq;
    $(".sr-status").textContent = t("sr_loading");
    try {
      const out = await Kohra.api("/routes/compare", body);
      if (my !== seq) return;
      data = out;
      render();
    } catch (e) {
      if (my !== seq) return;
      data = null;
      $(".sr-cards").replaceChildren();
      $(".sr-status").textContent = e?.text || t("sr_error");
      $(".sr-status").appendChild(Kohra.retry(() => { key = null; return load(); }));
    }
  }

  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(load, 400); };
  // Roads are compared once per Check (app.js), not again on every timeline tap.
  Kohra.on("forecast", later);
  Kohra.on("copilot:action", (a) => { if (a.type === "routes" && a.compare) { data = a.compare; panel.hidden = false; render(); } });
  Kohra.on("lang", render);
  render();
})();
