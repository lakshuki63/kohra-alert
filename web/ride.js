"use strict";
/* Ride Mode: a mounted, hands-free screen for the drive itself.

   Phone use while driving is an offence (MV Act s.184), so while moving the
   screen has only two big buttons (Mute, End ride) and speaks its warnings.
   Re-route appears only when you are stopped. Logic lives in ride-core.js;
   this file handles GPS, Wake Lock, speech and drawing.
   Uses app.js globals: result, selected, trip, api, t, lang, fmt, bandName, BAND_COLORS.

   Simulate replays the departure selected in the timeline at a speed you pick
   (1x to 120x: N seconds of ride per real second). It holds still while a
   warning is spoken, so each one plays where it belongs on the road.
*/
const Ride = (() => {
  const C = window.RideCore;
  const GPS_LOST_MS = 15000;
  const STOPPED_KMH = 3;
  const SIM_SPEEDS = [1, 10, 30, 60, 120];
  const FRAME_MS = 200; // simulation steps 5 times a second, so the vehicle moves smoothly
  const MAX_HOLD_MS = 9000; // never wait longer than this for one spoken line
  const LEAD_KM = 15; // replay demo: start this far before the first under-50 m stretch
  const WAIT_FF = 30; // a parked demo runs its clock this many times faster: "waiting for fog to thin"
  const MAX_WAIT_H = 8;
  const VEHICLE_ICON = { bike: "🏍️", car: "🚗", truck: "🚚" };
  let st = null; // ride state, null when no ride
  let muted = false;
  let simSpeed = 60;
  let rideMap = null, rideLayer = null, meMarker = null;
  Kohra.rideMap = () => rideMap; // features draw their own layers on the ride map
  // The ride clock as IST "YYYY-MM-DDTHH:MM" (a demo ride replays a later departure, so it is not now)
  const localIso = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  // ---------- beep: two short tones before each warning ----------
  let actx = null;
  function audio() {
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!actx && A) actx = new A();
      if (actx && actx.state === "suspended") actx.resume();
    } catch (_) { actx = null; }
    return actx;
  }
  function beep() {
    const a = audio();
    if (!a) return 0;
    [0, 0.22].forEach((at) => {
      const o = a.createOscillator(), g = a.createGain(), t0 = a.currentTime + at;
      o.type = "sine";
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
      o.connect(g).connect(a.destination);
      o.start(t0);
      o.stop(t0 + 0.18);
    });
    return 450;
  }

  // ---------- speech (one queue for the site: web/speech.js) ----------
  /* A warning: beep, then the spoken line. The simulation holds until both are done. */
  /* kind "fog" or "dir" lines follow the Fog alerts / Directions switches; other lines always play.
     While the assistant is busy, the speech queue holds warnings (speech.hold), so voices never mix. */
  const VOICE_KEY = "kohra.rideVoice";
  const voice = (() => { try { return { fog: true, dir: true, ...JSON.parse(localStorage.getItem(VOICE_KEY) || "{}") }; } catch (_) { return { fog: true, dir: true }; } })();
  Kohra.rideVoice = voice;
  function speak(text, withBeep = true, kind = null) {
    if (muted || !st || (kind && !voice[kind])) return;
    const ms = withBeep ? beep() : 0;
    st.holdUntil = Date.now() + ms;
    st.holdMax = Date.now() + ms + MAX_HOLD_MS;
    const go = () => st && !muted && Kohra.speak(text, { priority: "warning", lang, tag: kind ? `ride-${kind}` : "ride" });
    if (ms) setTimeout(go, ms);
    else go();
  }
  const holding = () =>
    (st && (Kohra.rideHold || Kohra.askActive)) || // the demo also waits while the assistant is busy // a feature is listening for an answer (copilot-ride: "stop there? yes/no")
    (st && !muted && Date.now() < st.holdMax && (Date.now() < st.holdUntil || Kohra.speech.busy));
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
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 16 }).addTo(rideMap);
      rideLayer = L.layerGroup().addTo(rideMap);
    }
    rideLayer.clearLayers();
    st.zoneKey = null;
    L.polyline(st.result.path, { color: "#7cc4ff", weight: 6, opacity: 0.8 }).addTo(rideLayer);
    const icon = L.divIcon({
      className: "veh", iconSize: [44, 44], iconAnchor: [22, 22],
      html: `<span class="veh-emoji">${VEHICLE_ICON[st.result.vehicle] || VEHICLE_ICON.car}</span>`,
    });
    meMarker = L.marker(st.result.path[0], { icon, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(rideLayer);
    drawZones();
    rideMap.invalidateSize();
    rideMap.fitBounds(L.latLngBounds(st.result.path), { padding: [20, 20] });
  }
  /* Fog ahead, coloured by how far you'll see: yellow 200-500 m, orange 50-200 m, red under 50 m. */
  function drawZones() {
    const key = st.zones.map((z) => z.parts.map((p) => `${p.startKm.toFixed(1)}:${p.band}`).join(",")).join("|");
    if (key === st.zoneKey) return;
    st.zoneKey = key;
    if (st.zoneLayer) rideLayer.removeLayer(st.zoneLayer);
    st.zoneLayer = L.layerGroup(st.zones.flatMap((z) => z.parts.map((p) =>
      L.polyline(C.slice(st.route, p.startKm, p.endKm), { color: BAND_COLORS[p.band], weight: 10, opacity: 0.95, interactive: false })))).addTo(rideLayer);
    meMarker?.bringToFront?.();
  }
  /* The emoji faces left; mirror it when heading east so it never drives upside down. */
  function pointVehicle(km) {
    const el = meMarker?.getElement()?.querySelector(".veh-emoji");
    if (!el) return;
    const h = C.headingAt(st.route, km);
    el.style.transform = h < 180 ? `rotate(${h - 90}deg) scaleX(-1)` : `rotate(${h - 270}deg)`;
  }

  // ---------- ride ----------
  function istNow() {
    const iso = new Date(Date.now() + 5.5 * 3600e3).toISOString();
    return { hour: `${iso.slice(0, 13)}:00`, frac: +iso.slice(14, 16) / 60 };
  }

  /* Replay demo: start ~15 km before a stretch under 50 m, warned 10 km ahead, so the warnings,
     the stop offer and the stop all play. That morning had fog from km 0, so it may take a
     later departure (the nearest one where such a stretch comes up ahead), shown on screen.
     Of the departures that have one, the one with the least road left after it, so the fog
     ending also comes up within a minute at 120x. */
  function demoDeparture(result, sel) {
    let d = result.departures[sel] || result.departures[0], demo = null;
    if (result.replay) {
      result.departures.forEach((x) => {
        const s = C.demoStart(result, result.times.indexOf(x.time), LEAD_KM - 10);
        if (s && (!demo || s.km > demo.km)) { d = x; demo = s; }
      });
    }
    return { d, demo };
  }
  // The demo button names the departure the demo will really use (a replay may pick a later one)
  Kohra.on("departure", ({ index }) => {
    const r = Kohra.state.result;
    if (!r?.replay || !r.path || !r.bands) return;
    $("ride-sim").textContent = t("ride_sim", { time: fmt(demoDeparture(r, index).d.time) });
  });

  function start(simulate) {
    if (!result || !result.path || !result.bands) return;
    let k0, startFrac, clock0;
    let demo = null;
    if (simulate) {
      const pick = demoDeparture(result, selected);
      const d = pick.d;
      demo = pick.demo;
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
      ann: new C.Announcer(), off: {}, km: demo ? demo.km : 0, hint: null, speed: null, t0: null, km0: null, planH: 0,
      zones: [], lastFixWall: Date.now(), gpsLost: false, stoppedSince: null, arrived: false, waiting: true,
      paused: false, holdUntil: 0, holdMax: 0,
    };
    st.zones = C.zones(result, k0, startFrac, 0, 0, null);
    st.turns = C.turns(st.route).map((x) => ({ ...x, said: new Set() }));
    // Replay demo: start ~15 km before the first under-50 m stretch, so its warnings, the stop
    // offer and the stop all play (that morning had fog from km 0)
    const startKm = demo ? demo.km : 0;
    if (startKm) st.zones = C.zones(result, k0, startFrac, 0, startKm, null);
    $("ride").hidden = false;
    $("ride-sim-tag").hidden = !simulate;
    $("sim-ctl").hidden = !simulate;
    $("ride-sim-from").hidden = !simulate;
    if (simulate) $("ride-sim-from").textContent = t("ride_sim_from", { time: fmt(clock0) });
    document.body.classList.add("riding");
    audio(); // created inside the tap, so the beeps are allowed to play
    speak(t("v_start"), false); // also unlocks speech on browsers that need a tap first
    lockScreen();
    drawMap();
    pointVehicle(startKm);
    render();
    Kohra.riding = true;
    Kohra.speech.setMuted(muted); // the mute button silences every spoken line while riding
    Kohra.emit("ride:start", { sim: simulate, vehicle: result.vehicle, result });
    if (simulate) {
      st.simulator = new C.Simulator(st.route, result, () => st.zones, startKm);
      st.timer = setInterval(() => {
        if (!st || st.paused || (holding() && !st.parked)) return render(); // parked, the wait runs on under speech
        const f = st.simulator.tick((simSpeed * FRAME_MS * (st.parked ? WAIT_FF : 1)) / 1000, parkLimit());
        onFix({ coords: f.coords, timestamp: clock0 + f.simT * 1000 });
        parkCheck();
        if (f.done) {
          clearInterval(st.timer);
          st.simDone = true;
          render();
        }
      }, FRAME_MS);
    } else if (!navigator.geolocation) {
      denied("ride_nogps");
    } else {
      st.watch = navigator.geolocation.watchPosition(onFix, onGpsError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
      st.gpsTimer = setInterval(checkGps, 3000);
    }
  }

  /* The demo follows its own advice: under 50 m ahead ("consider stopping") it pulls in at the
     co-pilot's stop if one was accepted (else just before the stretch) and waits there, clock
     fast-forwarded, until the dense fog has lifted; then it drives on. Never a 15 km/h crawl. */
  const stopAhead = () => st.zones.find((z) => z.stop && z.endKm > st.simulator.km);
  function parkLimit() {
    if (!st.sim || st.parked) return st.parked ? st.simulator.km : Infinity;
    // a stop you said yes to is kept even if the forecast for the stretch shifts on the way
    if (st.wp && st.wp.km > st.simulator.km - 0.5) return Math.max(st.simulator.km, st.wp.km);
    const z = stopAhead();
    if (!z) return Infinity;
    if (st.simulator.km >= z.startKm) return st.simulator.km; // already inside: stop now
    return Math.max(st.simulator.km, z.startKm - 0.3);
  }
  function parkCheck() {
    if (!st.sim) return;
    const km = st.simulator.km;
    if (!st.parked) {
      const lim = parkLimit();
      if (Number.isFinite(lim) && km >= lim - 0.01) {
        st.parked = { since: st.simulator.t, at: st.wp && Math.abs(st.wp.km - km) < 1 ? st.wp.name : null };
        speak(st.parked.at ? t("v_parked_at", { name: st.parked.at }) : t("v_parked"), true, "fog");
        Kohra.emit("ride:position", { lat: st.pos[0], lon: st.pos[1], speed: 0, km, sim: true, offRoute: false, accuracy: 0,
          at: localIso(st.clock), heading: Math.round(C.headingAt(st.route, km)), left_h: st.remainingH, left_km: Math.max(0, st.route.total - km) });
      }
      return;
    }
    // go on once no dense fog (under 200 m) is left within 20 km, or after MAX_WAIT_H
    const dense = st.zones.some((z) => z.band <= 1 && z.endKm > km && z.startKm < km + 20);
    if (!dense || st.simulator.t - st.parked.since > MAX_WAIT_H * 3600) {
      st.parked = null;
      st.wp = null;
      speak(t("v_thinned"), true, "fog");
    }
  }
  /* Skip to the next fog change (demo only): drives on in 2-minute steps (the forecast for the road
     ahead is redone each step, as in the ride) until something changes: a warning, a stop, fog
     ending; parked, until the wait is over. */
  function skip() {
    if (!st?.sim || !st.simulator || st.simDone) return;
    const n0 = st.said, parked0 = !!st.parked;
    for (let i = 0; i < 600; i++) {
      const f = st.simulator.tick(120, parkLimit());
      onFix({ coords: f.coords, timestamp: st.clock0 + f.simT * 1000 });
      parkCheck();
      if (!st || f.done || st.said !== n0 || !!st.parked !== parked0) break;
    }
  }
  Kohra.on("copilot:waypoint", (stop) => { if (st) st.wp = stop; });

  /* Turn-by-turn, from the road's shape (C.turns): "In 1 kilometre, turn left", "In 500 metres, …",
     then "Turn left now". Never while parked; a turn already behind (Skip, a jump) stays silent. */
  const nextTurn = () => st.turns?.find((x) => x.km > st.km - 0.05);
  function turnCheck() {
    if (!st.turns || st.parked) return;
    for (const x of st.turns) {
      if (x.km >= st.km - 0.05 || x.said.has("now")) continue;
      // reached between two fixes (a fast demo moves ~250 m a frame): still say it, if just now
      if (st.km - x.km < 0.4 && x.said.size) speak(t("v_turn_now", { dir: t(`turn_${x.dir}`) }), false, "dir");
      ["1km", "500m", "now"].forEach((k) => x.said.add(k));
    }
    const x = nextTurn();
    if (!x) return;
    const d = x.km - st.km, dir = t(`turn_${x.dir}`);
    const once = (k, text) => { if (!x.said.has(k)) { ["1km", "500m", "now"].slice(0, ["1km", "500m", "now"].indexOf(k) + 1).forEach((y) => x.said.add(y)); speak(text, false, "dir"); } };
    if (d <= 0.15) once("now", t("v_turn_now", { dir }));
    else if (d <= 0.6) once("500m", t("v_turn_soon", { d: t("v_d_500m"), dir: lower(dir) }));
    else if (d <= 1.1) once("1km", t("v_turn_soon", { d: t("v_d_1km"), dir: lower(dir) }));
  }
  const lower = (s) => (Kohra.state.lang !== "hi" ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  const TURN_ARROW = { slight_left: "⬉", left: "⬅", sharp_left: "↶", slight_right: "⬈", right: "➡", sharp_right: "↷" };
  function renderTurn() {
    const box = $("ride-turn"), x = st.parked || !voice.dir ? null : nextTurn();
    box.hidden = !x;
    if (!x) return;
    const d = Math.max(0, x.km - st.km);
    const dist = d < 1 ? t("turn_m", { n: Math.max(0, Math.round(d * 10) * 100) }) : t("turn_km", { n: d < 10 ? d.toFixed(1) : Math.round(d) });
    const soon = d <= 5;
    box.className = `ride-turn${d <= 1.1 ? " soon" : ""}`;
    $("ride-turn-arrow").textContent = soon ? TURN_ARROW[x.dir] : "⬆";
    $("ride-turn-text").textContent = soon ? t("turn_in", { dir: t(`turn_${x.dir}`), d: dist }) : t("turn_straight", { d: dist });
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
    if (onRoute) {
      if (s.km > st.km) st.planH += C.plannedHours(st.result.points, st.zones, st.km, s.km);
      st.km = s.km;
    }
    st.lastT = now;
    // judge "stopped" on the raw reading: the smoothed speed lags a few fixes behind
    const raw = v ?? st.speed;
    st.stoppedSince = raw != null && raw < STOPPED_KMH ? st.stoppedSince ?? now : null;
    if (raw != null && raw < STOPPED_KMH) st.speed = raw;

    const elapsedH = (now - st.t0) / 3.6e6;
    const actual = { startKm: st.km0, km: st.km - st.km0, hours: elapsedH, planH: st.planH };
    st.zones = C.zones(st.result, st.k0, st.startFrac, elapsedH, st.km, actual);
    st.remainingH = C.etaHours(st.result, st.k0, st.startFrac, elapsedH, st.km, actual);
    st.clock = st.clock0 === null ? Date.now() : now;
    for (const item of st.ann.update(st.km, st.zones)) {
      if (st.parked && item.kind !== "leave") continue; // parked to wait it out: no "find a place to stop"
      st.said = (st.said || 0) + 1;
      speak(line(item), true, "fog");
      Kohra.emit("ride:warning", { kind: item.kind, zone: item.zone, km: item.km });
    }
    turnCheck();
    Kohra.emit("ride:position", {
      lat, lon, speed: st.speed == null ? null : Math.round(st.speed), km: st.km, sim: st.sim, offRoute: st.ann.offRoute, accuracy, parked: !!st.parked,
      at: localIso(st.clock), heading: Math.round(C.headingAt(st.route, st.km)),
      left_h: st.remainingH, left_km: Math.max(0, st.route.total - st.km), // the ETA line's own numbers
    });
    emitZone();
    if (!st.arrived && st.km >= st.route.total - 0.3) {
      st.arrived = true;
      speak(t("v_arrive"));
      Kohra.emit("ride:arrive", { km: st.km, sim: st.sim });
    }
    if (meMarker) {
      const shown = st.sim || st.ann.offRoute ? st.pos : C.pointAt(st.route, st.km);
      meMarker.setLatLng(st.sim ? st.pos : shown);
      pointVehicle(st.km);
      rideMap.invalidateSize({ pan: false }); // the panel can change size (controls, status lines)
      rideMap.setView(st.pos, Math.max(rideMap.getZoom(), 13), { animate: false });
    }
    drawZones();
    render();
  }

  /* ride:fogzone fires when the next fog zone changes, or when we enter or leave it. */
  function emitZone() {
    let zone = st.zones.find((z) => z.endKm > st.km) || null;
    const inside = !!zone && st.km >= zone.startKm;
    if (zone) { // where the fog really ends: zones that touch run on (dense, then under 50 m, then dense)
      let end = zone.endKm;
      for (const z of st.zones) if (z.startKm >= zone.startKm && Math.abs(z.startKm - end) < 0.5) end = z.endKm;
      zone = { ...zone, fogEndKm: end };
    }
    const key = zone ? `${zone.id}|${zone.band}|${zone.stop}|${inside}` : "none";
    if (key === st.fogKey) return;
    st.fogKey = key;
    Kohra.emit("ride:fogzone", { zone, inside, km: st.km, aheadKm: zone && !inside ? zone.startKm - st.km : 0 });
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
      Kohra.emit("forecast", result);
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
    if (!quiet) Kohra.speech.stop();
    Kohra.speech.setMuted(false); // mute belongs to the ride
    const ended = { km: st.km, sim: st.sim, arrived: st.arrived };
    st = null;
    Kohra.riding = false;
    Kohra.emit("ride:end", ended);
    $("ride").hidden = true;
    document.body.classList.remove("riding");
  }

  // ---------- screen ----------
  const kmh = (v) => `${v} ${t("ride_kmh")}`;

  function render() {
    if (!st) return;
    $("ride-mute").textContent = muted ? t("ride_unmute") : t("ride_mute");
    for (const k of ["fog", "dir"]) {
      const b = $(`ride-v-${k}`);
      b.textContent = t(`ride_v_${k}`, { state: t(voice[k] ? "ride_on" : "ride_off") });
      b.setAttribute("aria-pressed", String(voice[k]));
    }
    $("ride-mute").setAttribute("aria-pressed", String(muted));
    if (st.sim) {
      const tag = st.simDone ? t("sim_done") : st.paused ? t("sim_paused") : holding() ? t("sim_speaking") : `${simSpeed}×`;
      $("ride-sim-tag").textContent = `${t("sim_tag")} · ${tag}`;
      document.querySelectorAll("#sim-ctl [data-x]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.x === simSpeed)));
      $("sim-pause").textContent = st.paused ? t("sim_resume") : t("sim_pause");
      $("sim-pause").setAttribute("aria-pressed", String(st.paused));
    }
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
    if (st.parked) { // the demo waiting out the fog: say so in the big card
      box.className = "ride-zone severe inside";
      $("ride-zone-label").textContent = st.parked.at ? `${t("ride_parked")} · ${st.parked.at}` : t("ride_parked");
      $("ride-zone-safe").textContent = `⏩ ${fmt(st.clock)}`;
    }
    renderTurn();
    const sp = st.speed == null ? null : Math.round(st.speed);
    $("ride-speed").textContent = sp == null ? "–" : kmh(sp);
    $("ride-speed").className = safeNow != null && sp != null && sp > safeNow + 5 ? "over" : "";
    $("ride-safe").textContent = inside ? (zone.stop ? t("ride_stop") : kmh(zone.safe)) : t("ride_road_limit");

    let status;
    if (st.denied) status = t(st.denied);
    else if (st.waiting) status = st.sim ? "" : t("ride_gps_wait"); // a demo has its first fix one frame later
    else if (st.gpsLost) status = t("ride_gps_lost");
    else if (st.arrived) status = t("ride_arrived");
    else if (st.ann.offRoute) status = t("ride_offroute");
    else {
      const left = Math.max(0, st.route.total - st.km);
      status = t("ride_eta", { km: left.toFixed(0), time: fmt(new Date(st.clock + st.remainingH * 3.6e6)) });
    }
    if (st.parked) status = `${t("ride_parked")} · ⏩ ${WAIT_FF}×`;
    if (st.offline) status = `${t("ride_offline_tag")} · ${status}`;
    $("ride-status").textContent = status;
    $("ride-status").className = `ride-status${st.denied || st.gpsLost || st.ann.offRoute ? " bad" : ""}`;
    // Re-route only when stopped: never a reason to touch the phone while moving
    $("ride-reroute").hidden = st.sim || !st.ann.offRoute || st.stoppedSince == null;
  }

  // ---------- buttons ----------
  /* Network lost mid-ride: the warnings come from the forecast already loaded, so they go on;
     say "offline" once per ride, and show it until the network is back. */
  addEventListener("offline", () => {
    if (!st) return;
    st.offline = true;
    if (!st.saidOffline) { st.saidOffline = true; speak(t("ride_offline"), false); }
    render();
  });
  addEventListener("online", () => { if (st) { st.offline = false; render(); } });

  $("ride-start").onclick = () => start(false);
  $("ride-sim").onclick = () => start(true);
  $("ride-end").onclick = () => end(false);
  $("ride-reroute").onclick = reroute;
  document.querySelectorAll("#sim-ctl [data-x]").forEach((b) => {
    b.onclick = () => {
      simSpeed = +b.dataset.x;
      render();
    };
  });
  $("sim-skip").onclick = skip;
  $("sim-pause").onclick = () => {
    if (!st) return;
    st.paused = !st.paused;
    // A paused demo is a stopped vehicle: features that wait for a stop (Ask Kohra, Share) open up.
    if (st.paused && st.pos) {
      st.speed = 0;
      Kohra.emit("ride:position", { lat: st.pos[0], lon: st.pos[1], speed: 0, km: st.km, sim: true, offRoute: st.ann.offRoute, accuracy: 0,
        at: st.clock ? localIso(st.clock) : undefined, heading: Math.round(C.headingAt(st.route, st.km)),
        left_h: st.remainingH, left_km: Math.max(0, st.route.total - st.km) });
    }
    render();
  };
  for (const k of ["fog", "dir"]) {
    $(`ride-v-${k}`).onclick = () => {
      voice[k] = !voice[k];
      try { localStorage.setItem(VOICE_KEY, JSON.stringify(voice)); } catch (_) { /* private mode */ }
      if (!voice[k]) Kohra.speech.cancel(`ride-${k}`);
      render();
    };
  }
  $("ride-mute").onclick = () => {
    muted = !muted;
    Kohra.speech.setMuted(muted);
    render();
  };

  return { start, end, render, get active() { return !!st; }, get state() { return st; } };
})();
