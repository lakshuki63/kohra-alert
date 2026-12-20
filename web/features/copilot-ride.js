"use strict";
/* Proactive co-pilot in Ride Mode (feature copilot-ride). Speaks without being asked:
   - ~12 km before a dense-fog zone (under 200 m): fog length and the best stop before it
     (POST /copilot/ahead), then the mic opens for 6 s: "yes / haan" makes that stop the next
     waypoint (marker on the map, distance countdown 5, 2, 1 km), "no / nahi" carries on.
     Yes/No buttons do the same for a tap. The demo ride holds while it listens.
   - inside fog: "fog ends in X km", every 5 km over the last 20 km, every 20 km before.
   - on a bike, when it feels 5 °C or colder: the next place to eat or drink chai.
   Every line goes through Kohra.speak, so Mute silences it; muted, the mic never opens. */
(() => {
  const t = Kohra.t;
  const OFFER_FROM_KM = 13, OFFER_TO_KM = 6; // offer when the dense zone is this far ahead
  const LISTEN_MS = 6000;
  const COUNTDOWN_KM = [5, 2, 1];
  const FOG_EVERY_KM = 5;
  const COLD_EVERY_H = 0.5; // check feels-like every 30 min of ride time
  const box = document.getElementById("ride-extras");
  if (!box) return;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/copilot-ride.css?v=${v}`;
  document.head.appendChild(css);

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const YES = /\b(yes|yeah|yep|ok|okay|sure|haan|han|ha|ji)\b|हाँ|हां|हा|जी|ठीक/i;
  const NO = /\b(no|nope|nahi|nahin|na)\b|नहीं|नही|ना/i;

  let s = null; // per-ride state
  const reset = () => { s = { offered: new Set(), zone: null, inside: false, km: 0, lastFogKm: null, wp: null, said: new Set(), coldAt: null, pos: null, busy: false }; };

  const el = document.createElement("section");
  el.className = "cr";
  el.hidden = true;
  el.innerHTML = `<p class="cr-q"></p><p class="cr-status" role="status"></p>
    <div class="cr-row"><button type="button" class="ride-btn cr-yes"></button><button type="button" class="ride-btn cr-no"></button></div>`;
  box.prepend(el);
  const wpEl = document.createElement("p");
  wpEl.className = "cr-wp";
  wpEl.hidden = true;
  box.prepend(wpEl);
  const $ = (q) => el.querySelector(q);

  // Fog alerts switched off in Ride Mode silences these too
  const say = (text) => {
    if (Kohra.rideVoice && !Kohra.rideVoice.fog) return;
    Kohra.speak(text, { priority: "warning", lang: Kohra.state.lang, tag: "copilot-ride" });
  };
  const muted = () => Kohra.speech?.muted;
  const lang = () => (Kohra.state.lang === "hi" ? "hi-IN" : "en-IN");
  const ctx = () => ({ trip: Kohra.copilot?.trip(), here: Kohra.copilotHere?.here() });

  function whenQuiet(fn) {
    const start = Date.now();
    const tick = () => (Kohra.speech?.busy && Date.now() - start < 15000 ? setTimeout(tick, 250) : fn());
    tick();
  }

  // ---------- the offer ----------
  async function offer(zone) {
    const c = ctx();
    if (!c.trip || s.busy) return;
    s.busy = true;
    try {
      const out = await Kohra.api("/copilot/ahead", {
        what: "fog", lang: Kohra.state.lang, context: c,
        zone: { start_km: zone.startKm, end_km: zone.endKm, band: zone.band, safe_kmh: zone.safe }, // what the screen shows
      });
      if (!s || !out.say) return;
      say(out.say);
      if (!out.stop) return;
      s.pending = out.stop;
      $(".cr-q").textContent = `${out.stop.name} · ${Math.round(out.stop.km_ahead)} km — ${t("cr_stop_q")}`;
      $(".cr-yes").textContent = t("cr_yes");
      $(".cr-no").textContent = t("cr_no");
      $(".cr-status").textContent = "";
      el.hidden = false;
      whenQuiet(listen);
      setTimeout(() => { if (s && s.pending === out.stop && !s.listening) close(); }, 30000);
    } catch (e) {
      console.warn("copilot-ride: offer failed", e);
    } finally {
      if (s) s.busy = false;
    }
  }

  function close() {
    el.hidden = true;
    Kohra.rideHold = false;
    if (s) s.pending = null;
  }

  function listen() {
    if (!s?.pending || !Recognition || muted() || Kohra.rideVoice?.fog === false || Kohra.askActive) return; // the buttons still work
    const rec = new Recognition();
    rec.lang = lang();
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    let heard = "";
    s.listening = true;
    Kohra.rideHold = true;
    $(".cr-status").textContent = t("cr_listening");
    el.classList.add("listening");
    const stop = setTimeout(() => rec.stop(), LISTEN_MS);
    rec.onresult = (ev) => { heard = [...ev.results[0]].map((a) => a.transcript).join(" "); };
    rec.onerror = () => {};
    rec.onend = () => {
      clearTimeout(stop);
      el.classList.remove("listening");
      if (!s) return;
      s.listening = false;
      Kohra.rideHold = false;
      $(".cr-status").textContent = heard;
      if (YES.test(heard) && !NO.test(heard)) answer(true);
      else if (NO.test(heard)) answer(false);
    };
    try { rec.start(); } catch (_) { s.listening = false; Kohra.rideHold = false; }
  }

  function answer(yes) {
    const stop = s?.pending;
    close();
    if (!stop) return;
    if (!yes) { say(t("cr_ok_continue")); return; }
    setWaypoint(stop);
  }
  $(".cr-yes").onclick = () => answer(true);
  $(".cr-no").onclick = () => answer(false);

  // ---------- waypoint ----------
  let wpLayer = null;
  function setWaypoint(stop) {
    s.wp = stop;
    s.said = new Set(COUNTDOWN_KM.filter((d) => stop.km - s.km < d).map(String));
    const map = Kohra.rideMap?.();
    if (map && window.L) {
      wpLayer?.remove();
      wpLayer = L.layerGroup().addTo(map);
      L.circleMarker([stop.lat, stop.lon], { radius: 11, color: "#fff", weight: 3, fillColor: "#2e9e5b", fillOpacity: 1 })
        .bindTooltip(stop.name, { permanent: true, direction: "top" }).addTo(wpLayer);
    }
    say(t("cr_set", { name: stop.name, d: Math.max(1, Math.round(stop.km - s.km)) }));
    renderWp();
    Kohra.emit("copilot:waypoint", stop);
  }

  function renderWp() {
    if (!s?.wp) { wpEl.hidden = true; return; }
    wpEl.hidden = false;
    wpEl.textContent = t("cr_next_stop", { name: s.wp.name, d: Math.max(0, s.wp.km - s.km).toFixed(1) });
  }

  function trackWaypoint() {
    const wp = s.wp;
    if (!wp) return;
    const left = wp.km - s.km;
    for (const d of COUNTDOWN_KM) {
      if (left <= d && left > 0.4 && !s.said.has(String(d))) {
        s.said.add(String(d));
        COUNTDOWN_KM.filter((x) => x > d).forEach((x) => s.said.add(String(x)));
        say(t(d === 1 ? "cr_countdown_1" : "cr_countdown", { name: wp.name, d }));
      }
    }
    if (left <= 0.4 && left > 0 && !s.said.has("near")) { s.said.add("near"); say(t("cr_near", { name: wp.name })); }
    if (left <= 0 && !s.said.has("there")) {
      s.said.add("there");
      say(t("cr_arrived", { name: wp.name }));
      setTimeout(() => { if (s?.wp === wp) { s.wp = null; wpLayer?.remove(); renderWp(); } }, 20000);
    }
    renderWp();
  }

  // ---------- inside fog ----------
  function fogCountdown() {
    const z = s.zone;
    if (!z || !s.inside) { s.lastFogKm = null; return; }
    const left = (z.fogEndKm ?? z.endKm) - s.km;
    // every 5 km near the end; on a long stretch every 20 km before that, so it never nags
    const step = left <= 20 ? FOG_EVERY_KM : 20;
    const mark = Math.floor(left / step) * step;
    if (s.lastFogKm == null) { s.lastFogKm = mark; return; } // ride.js has just said "entering fog"
    if (mark < s.lastFogKm && mark >= FOG_EVERY_KM) {
      s.lastFogKm = mark;
      say(t("cr_fog_ends", { d: mark }));
    }
  }

  // ---------- cold on a bike ----------
  async function coldCheck(p) {
    if (Kohra.state.result?.vehicle !== "bike" || !p.at || s.busy) return;
    const h = new Date(p.at).getTime() / 3.6e6;
    if (s.coldAt != null && h - s.coldAt < COLD_EVERY_H) return;
    s.coldAt = h;
    const c = ctx();
    if (!c.trip) return;
    try {
      const out = await Kohra.api("/copilot/ahead", { what: "cold", lang: Kohra.state.lang, context: c });
      if (s && out.cold && out.say) say(out.say);
    } catch (e) { console.warn("copilot-ride: cold check failed", e); }
  }

  Kohra.on("ride:start", () => { reset(); close(); wpLayer?.remove(); renderWp(); });
  Kohra.on("ride:end", () => { close(); wpLayer?.remove(); s = null; renderWp(); Kohra.speech?.cancel("copilot-ride"); });
  Kohra.on("ride:fogzone", (z) => {
    if (!s) return;
    s.zone = z.zone;
    s.inside = !!z.inside;
  });
  Kohra.on("ride:position", (p) => {
    if (!s) return;
    s.km = p.km;
    // an offer left unanswered goes once its stop is behind you, or the car has stopped anyway
    if (s.pending && !s.listening && (p.parked || s.km >= s.pending.km)) close();
    const z = s.zone;
    if (z && !s.inside && z.band <= 1) {
      const ahead = z.startKm - s.km, key = Math.round(z.startKm / 5);
      if (ahead <= OFFER_FROM_KM && ahead >= OFFER_TO_KM && !s.offered.has(key)) {
        s.offered.add(key);
        offer(z);
      }
    }
    if (!p.parked) fogCountdown(); // the demo waiting out the fog: no "fog ends in" countdown
    trackWaypoint();
    coldCheck(p);
  });
  // inside fog, the next, worse stretch (under 50 m) is announced by Ride Mode: offer a stop for it too
  Kohra.on("ride:warning", (w) => {
    if (!s || w.kind !== "approach" || !w.zone || w.zone.band > 1) return;
    const key = Math.round(w.zone.startKm / 5);
    if (w.km > OFFER_FROM_KM || w.km < OFFER_TO_KM - 2 || s.offered.has(key)) return;
    s.offered.add(key);
    offer(w.zone);
  });
  Kohra.on("lang", renderWp);
})();
