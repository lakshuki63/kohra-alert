"use strict";
/* Co-pilot here: the co-pilot knows where you are. In Ride Mode every /ask carries context.here
   {lat, lon, km, speed_kmh, heading, route_id, at}; ask-kohra.js reads Kohra.copilotHere.here().
   Draws the co-pilot's answers: places it found (markers on the ride or plan map) and, after
   "emergency", a big card with the 112 call button and the nearest hospital and police. */
(() => {
  const t = Kohra.t;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/copilot-here.css?v=${v}`;
  document.head.appendChild(css);

  let pos = null; // last ride:position
  let layer = null, layerMap = null;

  function here() {
    if (!Kohra.riding || !pos) return null;
    const out = { km: pos.km, lat: pos.lat, lon: pos.lon, speed_kmh: pos.speed, heading: pos.heading, at: pos.at,
      left_h: pos.left_h, left_km: pos.left_km };
    const id = Kohra.state.result?.route_id;
    if (id) out.route_id = id;
    return out;
  }

  Kohra.on("ride:start", () => { pos = null; clearPlaces(); });
  Kohra.on("ride:position", (p) => { pos = p; });
  Kohra.on("ride:end", () => { pos = null; clearPlaces(); });

  function clearPlaces() {
    if (layer && layerMap) layerMap.removeLayer(layer);
    layer = layerMap = null;
  }

  function showPlaces(places) {
    const map = Kohra.riding ? Kohra.rideMap?.() : Kohra.map?.();
    if (!map || !window.L) return;
    clearPlaces();
    layerMap = map;
    layer = L.layerGroup().addTo(map);
    places.forEach((p, i) => {
      L.circleMarker([p.lat, p.lon], { radius: i ? 7 : 10, color: "#15171a", weight: 2, fillColor: i ? "#f2c14e" : "#2e9e5b", fillOpacity: 1 })
        .bindTooltip(`${p.name} · km ${Math.round(p.km)}`, { permanent: i === 0, direction: "top" })
        .addTo(layer);
    });
  }

  // ---------- emergency card ----------
  const card = document.createElement("section");
  card.className = "ch-sos";
  card.hidden = true;
  card.setAttribute("role", "alertdialog");
  card.innerHTML = `
    <h2 class="ch-sos-title"></h2>
    <a class="ch-call" href="tel:112"></a>
    <ul class="ch-list"></ul>
    <p class="ch-note"></p>
    <button type="button" class="ch-close"></button>`;
  document.body.appendChild(card);
  card.querySelector(".ch-close").onclick = () => { card.hidden = true; };

  function showEmergency(a) {
    card.querySelector(".ch-sos-title").textContent = t("ch_emergency");
    card.querySelector(".ch-call").textContent = t("ch_call");
    card.querySelector(".ch-close").textContent = t("ch_close");
    const list = card.querySelector(".ch-list");
    list.replaceChildren();
    for (const [key, p] of [["ch_hospital", a.hospital], ["ch_police", a.police]]) {
      if (!p) continue;
      const li = document.createElement("li");
      const b = document.createElement("b");
      b.textContent = `${t(key)}: `;
      li.append(b, `${p.name}, ${p.km_away} km ${t(p.direction === "ahead" ? "ch_ahead" : "ch_behind")}`);
      list.appendChild(li);
    }
    card.querySelector(".ch-note").textContent = window.KOHRA_FEATURES?.includes("safe-arrival") ? t("ch_shared") : "";
    card.hidden = false;
    const pts = [a.hospital, a.police].filter(Boolean).map((p) => ({ ...p, km: p.km }));
    if (pts.length) showPlaces(pts);
  }

  Kohra.on("copilot:action", (a) => {
    if (a.type === "places" && a.places?.length) showPlaces(a.places);
    if (a.type === "emergency") showEmergency(a);
  });

  Kohra.copilotHere = { here };
})();
