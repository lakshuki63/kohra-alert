"use strict";
/* Ride Mode: a mounted, hands-free screen for the drive itself.

   Phone use while driving is an offence (MV Act s.184), so while moving the
   screen has only two big buttons (Mute, End ride) and speaks its warnings.
   Re-route appears only when you are stopped. Logic lives in ride-core.js;
   this file handles GPS, Wake Lock, speech and drawing.
   Uses app.js globals: result, selected, trip, api, t, lang, fmt, bandName.
*/
const Ride = (() => {
  const C = window.RideCore;
  const GPS_LOST_MS = 15000;
  const STOPPED_KMH = 3;
  let st = null; // ride state, null when no ride
  let muted = false;
  let rideMap = null, rideLayer = null, meMarker = null;

  // ---------- speech ----------
  function voiceFor(code) {
    const voices = window.speechSynthesis?.getVoices() || [];
    return voices.find((v) => v.lang === code) || voices.find((v) => v.lang.startsWith(code.slice(0, 2))) || null;
  }
  function speak(text, force = false) {
    if ((muted && !force) || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === "hi" ? "hi-IN" : "en-IN";
    const v = voiceFor(u.lang);
    if (v) u.voice = v;
    u.rate = 1;
    window.speechSynthesis.speak(u);
  }
  const bandVoice = (b) => t(`vb_${st.result.band_defs[b].key}`);
  function line(item) {
    const z = item.zone;
    if (item.kind === "approach") return z.stop ? t("v_approach_stop", { d: item.km }) : t("v_approach", { d: item.km, band: bandVoice(z.band), v: z.safe });
    if (item.kind === "enter") return z.stop ? t("v_enter_stop") : t("v_enter", { v: z.safe });
    return t("v_leave");
  }

  // ---------- wake lock ----------
  async function lockScreen() {
    try {
      if ("wakeLock" in navigator && document.visibilityState === "visible") st.lock = await navigator.wakeLock.request("screen");
    } catch (_) { /* not supported or refused: the ride still works, the screen may dim */ }
  }
  document.addEventListener("visibilitychange", () => {
    if (st && document.visibilityState === "visible" && (!st.lock || st.lock.released)) lockScreen();
  });

  // ---------- map ----------
  function drawMap() {
    if (!rideMap) {
      rideMap = L.map("ride-map", { zoomControl: false, attributionControl: false });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 15 }).addTo(rideMap);
      rideLayer = L.layerGroup().addTo(rideMap);
    }
    rideLayer.clearLayers();
    L.polyline(st.result.path, { color: "#7cc4ff", weight: 6, opacity: 0.8 }).addTo(rideLayer);
    meMarker = L.circleMarker(st.result.path[0], { radius: 9, color: "#fff", weight: 3, fillColor: "#3fb68b", fillOpacity: 1 }).addTo(rideLayer);
    drawZones();
    rideMap.invalidateSize();
    rideMap.fitBounds(L.latLngBounds(st.result.path), { padding: [20, 20] });
  }
  function drawZones() {
    if (st.zoneLayer) rideLayer.removeLayer(st.zoneLayer);
    st.zoneLayer = L.layerGroup(st.zones.map((z) => {
      const pts = [];
      for (let km = z.startKm; km <= z.endKm; km += 0.5) pts.push(C.pointAt(st.route, km));
      return L.polyline(pts, { color: z.stop || z.band <= 1 ? "#e5484d" : "#f08a3c", weight: 9, opacity: 0.85 });
    })).addTo(rideLayer);
  }

  // ---------- ride ----------
  function istNow() {
    const iso = new Date(Date.now() + 5.5 * 3600e3).toISOString();
    return { hour: `${iso.slice(0, 13)}:00`, frac: +iso.slice(14, 16) / 60 };
  }

  function start(simulate) {
    if (!result || !result.path || !result.bands) return;
    let k0, startFrac, clock0;
    if (simulate) {
      const d = result.departures[selected] || result.departures[0];
      k0 = result.times.indexOf(d.time);
      startFrac = 0;
      clock0 = new Date(d.time).getTime();
    } else {
      const now = istNow();
      k0 = result.times.indexOf(now.hour);
      startFrac = now.frac;
      clock0 = null;
      if (k0 < 0) return showError("form-error", new AppError("ride_old"));
    }
    st = {
      sim: simulate, result, route: C.prepareRoute(result.path), k0, startFrac, clock0,
      ann: new C.Announcer(), off: {}, km: 0, hint: null, speed: null, t0: null, km0: null,
      zones: [], lastFixWall: Date.now(), gpsLost: false, stoppedSince: null, arrived: false, waiting: true,
    };
    st.zones = C.zones(result, k0, startFrac, 0, 0, null);
    $("ride").hidden = false;
    $("ride-sim-tag").hidden = !simulate;
    $("ride-sim-tag").textContent = t("ride_sim_tag");
    $("ride-sim-from").hidden = !simulate;
    if (simulate) $("ride-sim-from").textContent = t("ride_sim_from", { time: fmt(clock0) });
    document.body.classList.add("riding");
    speak(t("v_start"), false); // also unlocks speech on browsers that need a tap first
    lockScreen();
    drawMap();
    render();
    if (simulate) {
      st.simulator = new C.Simulator(st.route, result, () => st.zones);
      st.timer = setInterval(() => {
        // 30 s of ride per real second (30x) near fog; 150x on clear stretches, so a demo fits in minutes
        const km = st.simulator.km, next = st.zones.find((z) => z.endKm > km);
        const inside = next && km >= next.startKm;
        // fast-forward clear stretches and the middle of long zones; every announcement plays at 30x
        const fast = st.route.total - km > 3 && (!next || (inside ? km - next.startKm > 1 && next.endKm - km > 3 : next.startKm - km > 12));
        $("ride-sim-tag").textContent = fast ? t("ride_sim_fast") : t("ride_sim_tag");
        const f = st.simulator.tick(fast ? 150 : 30);
        onFix({ coords: f.coords, timestamp: clock0 + f.simT * 1000 });
        if (f.done) clearInterval(st.timer);
      }, 1000);
    } else if (!navigator.geolocation) {
      denied("ride_nogps");
    } else {
      st.watch = navigator.geolocation.watchPosition(onFix, onGpsError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
      st.gpsTimer = setInterval(checkGps, 3000);
    }
  }

  function onFix(pos) {
    if (!st) return;
    const now = pos.timestamp || Date.now();
    st.lastFixWall = Date.now();
    st.waiting = false;
    if (st.gpsLost) st.gpsLost = false;
    const { latitude: lat, longitude: lon, accuracy, speed } = pos.coords;
    const s = C.snap(st.route, lat, lon, st.hint);
    st.hint = s.index;
    st.pos = [lat, lon];
    if (st.t0 === null) {
      st.t0 = now;
      st.km0 = s.km;
      st.km = s.km;
    }
    if (st.ann.offRouteCheck(s.offM, accuracy, st.off)) speak(t("v_off"));
    const dtH = st.lastT ? (now - st.lastT) / 3.6e6 : 0;
    const onRoute = !st.ann.offRoute;
    const v = speed != null && speed >= 0 ? speed * 3.6 : dtH > 0 && onRoute ? Math.abs(s.km - st.km) / dtH : null;
    if (v != null) st.speed = st.speed == null ? v : 0.6 * v + 0.4 * st.speed;
    if (onRoute) st.km = s.km;
    st.lastT = now;
    // judge "stopped" on the raw reading: the smoothed speed lags a few fixes behind
    const raw = v ?? st.speed;
    st.stoppedSince = raw != null && raw < STOPPED_KMH ? st.stoppedSince ?? now : null;
    if (raw != null && raw < STOPPED_KMH) st.speed = raw;

    const elapsedH = (now - st.t0) / 3.6e6;
    const actual = { startKm: st.km0, km: st.km - st.km0, hours: elapsedH };
    st.zones = C.zones(st.result, st.k0, st.startFrac, elapsedH, st.km, actual);
    st.remainingH = C.remainingHours(st.result.points, st.km, st.route.total, actual);
    st.clock = st.clock0 === null ? Date.now() : now;
    for (const item of st.ann.update(st.km, st.zones)) speak(line(item));
    if (!st.arrived && st.km >= st.route.total - 0.3) {
      st.arrived = true;
      speak(t("v_arrive"));
    }
    if (meMarker) {
      meMarker.setLatLng(st.pos);
      rideMap.setView(st.pos, Math.max(rideMap.getZoom(), 12), { animate: false });
    }
    drawZones();
    render();
  }

  function onGpsError(err) {
    if (!st) return;
    if (err.code === err.PERMISSION_DENIED) return denied("ride_denied");
    checkGps(); // timeout or unavailable: treated as signal loss
  }

  function checkGps() {
    if (!st || st.sim || st.denied) return;
    if (Date.now() - st.lastFixWall > GPS_LOST_MS && !st.gpsLost) {
      st.gpsLost = true;
      speak(t("v_gps"));
      render();
    }
  }

  function denied(key) {
    st.denied = key;
    if (st.watch != null) navigator.geolocation.clearWatch(st.watch);
    render();
  }

  async function reroute() {
    if (!st || !st.pos || !trip.to) return;
    const btn = $("ride-reroute");
    btn.disabled = true;
    btn.textContent = t("ride_rerouting");
    try {
      const fresh = await api("/forecast", { origin: st.pos, destination: [trip.to.lat, trip.to.lon], vehicle: st.result.vehicle });
      result = fresh;
      selected = 0;
      end(true);
      start(false);
    } catch (e) {
      btn.textContent = asAppError(e).text;
    } finally {
      btn.disabled = false;
    }
  }

  function end(quiet) {
    if (!st) return;
    if (st.watch != null) navigator.geolocation.clearWatch(st.watch);
    clearInterval(st.timer);
    clearInterval(st.gpsTimer);
    st.lock?.release().catch(() => {});
    if (!quiet) window.speechSynthesis?.cancel();
    st = null;
    $("ride").hidden = true;
    document.body.classList.remove("riding");
  }

  // ---------- screen ----------
  const kmh = (v) => `${v} ${t("ride_kmh")}`;

  function render() {
    if (!st) return;
    $("ride-mute").textContent = muted ? t("ride_unmute") : t("ride_mute");
    $("ride-mute").setAttribute("aria-pressed", String(muted));
    const zone = st.zones.find((z) => z.endKm > st.km);
    const inside = zone && st.km >= zone.startKm;
    const box = $("ride-zone");
    let safeNow = null;
    if (!zone) {
      box.className = "ride-zone clear";
      $("ride-zone-label").textContent = t("ride_clear");
      $("ride-zone-band").textContent = t("ride_clear_sub");
      $("ride-zone-safe").textContent = "";
    } else {
      const sev = zone.stop || zone.band <= 1 ? "severe" : "moderate";
      box.className = `ride-zone ${sev}${inside ? " inside" : ""}`;
      $("ride-zone-label").textContent = inside ? t("ride_in_fog") : t("ride_fog_in", { km: (zone.startKm - st.km).toFixed(1) });
      $("ride-zone-band").textContent = bandName(zone.band);
      $("ride-zone-safe").textContent = zone.stop ? t("ride_stop") : kmh(zone.safe);
      if (inside) safeNow = zone.stop ? null : zone.safe;
    }
    const sp = st.speed == null ? null : Math.round(st.speed);
    $("ride-speed").textContent = sp == null ? "–" : kmh(sp);
    $("ride-speed").className = safeNow != null && sp != null && sp > safeNow + 5 ? "over" : "";
    $("ride-safe").textContent = inside ? (zone.stop ? t("ride_stop") : kmh(zone.safe)) : t("ride_road_limit");

    let status;
    if (st.denied) status = t(st.denied);
    else if (st.waiting) status = t("ride_gps_wait");
    else if (st.gpsLost) status = t("ride_gps_lost");
    else if (st.arrived) status = t("ride_arrived");
    else if (st.ann.offRoute) status = t("ride_offroute");
    else {
      const left = Math.max(0, st.route.total - st.km);
      status = t("ride_eta", { km: left.toFixed(0), time: fmt(new Date(st.clock + st.remainingH * 3.6e6)) });
    }
    $("ride-status").textContent = status;
    $("ride-status").className = `ride-status${st.denied || st.gpsLost || st.ann.offRoute ? " bad" : ""}`;
    // Re-route only when stopped: never a reason to touch the phone while moving
    $("ride-reroute").hidden = st.sim || !st.ann.offRoute || st.stoppedSince == null;
  }

  // ---------- buttons ----------
  $("ride-start").onclick = () => start(false);
  $("ride-sim").onclick = () => start(true);
  $("ride-end").onclick = () => end(false);
  $("ride-reroute").onclick = reroute;
  $("ride-mute").onclick = () => {
    muted = !muted;
    if (muted) window.speechSynthesis?.cancel();
    render();
  };
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => {}); // loads voices early on Chrome

  return { start, end, render, get active() { return !!st; }, get state() { return st; } };
})();
