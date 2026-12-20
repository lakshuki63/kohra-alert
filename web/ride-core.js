"use strict";
/* Ride Mode logic with no DOM, GPS or speech, so Node can test it (tests/ride_core.test.js).

   route    = prepareRoute(result.path)        polyline with cumulative km
   snap()   = where on the route a GPS fix is, and how far off it
   zones()  = fog zones ahead, for the hour you will actually reach each point
   Announcer = which voice line to say, at most once per zone per threshold
   Simulator = fake GPS that drives the route; each tick is N seconds of ride time
*/
(function (root) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const CLEAR = 4;
  const FOG_ZONE_MAX_BAND = 2; // moderate (200-500 m) or worse gets a zone; shallow fog only shows on the map
  const THRESHOLDS_KM = [10, 5, 2];
  const STOP_KMH = 15; // planned crawl through a "consider stopping" zone (simulation and ETA only)
  const MAX_KMH = 120;

  function haversineKm(a, b) {
    const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function prepareRoute(path) {
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + haversineKm(path[i - 1], path[i]));
    return { path, cum, total: cum[cum.length - 1] };
  }

  /* Closest point on the route. hint = last segment index, to search near it first. */
  function snap(route, lat, lon, hint) {
    const { path, cum } = route;
    const kx = 111.32 * Math.cos(rad(lat)), ky = 110.57; // km per degree, local flat projection
    const search = (from, to) => {
      let best = null;
      for (let i = Math.max(0, from); i < Math.min(path.length - 1, to); i++) {
        const ax = (path[i][1] - lon) * kx, ay = (path[i][0] - lat) * ky;
        const bx = (path[i + 1][1] - lon) * kx, by = (path[i + 1][0] - lat) * ky;
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
        const t = len2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
        const px = ax + t * dx, py = ay + t * dy, d = Math.hypot(px, py);
        if (!best || d < best.offKm) best = { index: i, offKm: d, km: cum[i] + t * (cum[i + 1] - cum[i]) };
      }
      return best;
    };
    let best = hint == null ? null : search(hint - 30, hint + 300);
    if (!best || best.offKm > 0.3) {
      const full = search(0, path.length);
      if (!best || full.offKm < best.offKm) best = full;
    }
    return { km: best.km, offM: best.offKm * 1000, index: best.index };
  }

  function pointAt(route, km) {
    const { path, cum } = route;
    km = Math.min(Math.max(km, 0), route.total);
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < km) i++;
    const seg = cum[i + 1] - cum[i], f = seg > 0 ? (km - cum[i]) / seg : 0;
    return [path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f];
  }

  /* The route's vertices between km a and b, with interpolated ends: for drawing a stretch. */
  function slice(route, a, b) {
    const { path, cum } = route;
    const out = [pointAt(route, a)];
    for (let i = 0; i < path.length; i++) if (cum[i] > a && cum[i] < b) out.push(path[i]);
    out.push(pointAt(route, b));
    return out;
  }

  /* Bearing in degrees clockwise from north, of the road at km. */
  function headingAt(route, km) {
    const a = pointAt(route, Math.max(0, km - 0.1)), b = pointAt(route, Math.min(route.total, km + 0.3));
    const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  /* Route travel time (h) from the start to km, from the forecast points' ETAs. */
  function routeEtaAt(points, km) {
    if (km <= points[0].km) return 0;
    for (let i = 1; i < points.length; i++) {
      if (km <= points[i].km) {
        const a = points[i - 1], b = points[i], f = (km - a.km) / (b.km - a.km || 1);
        return a.eta_h + (b.eta_h - a.eta_h) * f;
      }
    }
    return points[points.length - 1].eta_h;
  }

  /* Route speed (km/h) on the stretch containing km. */
  function routeSpeedAt(points, km) {
    for (let i = 1; i < points.length; i++) {
      if (km <= points[i].km || i === points.length - 1) {
        const a = points[i - 1], b = points[i];
        return (b.km - a.km) / Math.max(1e-6, b.eta_h - a.eta_h);
      }
    }
    return 50;
  }

  const zoneAt = (zoneList, km) => (zoneList || []).find((z) => km >= z.startKm && km < z.endKm);

  /* The speed we plan for at km: the route's speed, slowed to the safe speed in a fog zone. */
  function plannedSpeedAt(points, zoneList, km) {
    let v = Math.min(MAX_KMH, routeSpeedAt(points, km));
    const z = zoneAt(zoneList, km);
    if (z) v = Math.min(v, z.stop ? STOP_KMH : z.safe || v);
    return v;
  }

  /* Hours to drive from a to b at the route's own times, but no faster than the safe speed in fog zones. */
  function plannedHours(points, zoneList, a, b) {
    if (b <= a) return 0;
    const cuts = [a, b];
    for (const z of zoneList || []) for (const k of [z.startKm, z.endKm]) if (k > a && k < b) cuts.push(k);
    cuts.sort((x, y) => x - y);
    let h = 0;
    for (let i = 1; i < cuts.length; i++) {
      const x = cuts[i - 1], y = cuts[i];
      const base = routeEtaAt(points, y) - routeEtaAt(points, x);
      const z = zoneAt(zoneList, (x + y) / 2);
      h += z ? Math.max(base, (y - x) / (z.stop ? STOP_KMH : z.safe || MAX_KMH)) : base;
    }
    return h;
  }

  /* Hours from now to reach toKm. Starts from the planned time (route times, slowed to the safe
     speed in fog zones ahead) and scales it by your pace so far: how long the stretch you have
     driven took, against what was planned for it. (Extrapolating your average speed instead
     would let a slow town start or a fog zone balloon the ETA for the whole trip.)
     actual = {startKm, km travelled, hours elapsed, planH: planned hours for that stretch}.
     Trusted more with distance: 70 % after 30 km. */
  function remainingHours(points, fromKm, toKm, actual, zoneList) {
    const routeH = Math.max(0, plannedHours(points, zoneList, fromKm, toKm));
    if (!actual || actual.km < 2 || actual.hours <= 0) return routeH;
    const expectedH = actual.planH ?? routeEtaAt(points, actual.startKm + actual.km) - routeEtaAt(points, actual.startKm);
    if (expectedH <= 0) return routeH;
    const pace = Math.min(2.5, Math.max(0.5, actual.hours / expectedH));
    const w = Math.min(0.7, (actual.km / 30) * 0.7);
    return routeH * (w * pace + (1 - w));
  }

  /* Your pace against plan so far, as a factor on planned times: 1 = on plan.
     Trusted more with distance: 70 % after 30 km. */
  function paceFactor(points, actual) {
    if (!actual || actual.km < 2 || actual.hours <= 0) return 1;
    const expectedH = actual.planH ?? routeEtaAt(points, actual.startKm + actual.km) - routeEtaAt(points, actual.startKm);
    if (expectedH <= 0) return 1;
    const pace = Math.min(2.5, Math.max(0.5, actual.hours / expectedH));
    const w = Math.min(0.7, (actual.km / 30) * 0.7);
    return w * pace + (1 - w);
  }

  /* Drives forward along the road from curKm: each point's stretch of road gets the forecast
     for the hour you reach it, and you slow to the safe speed in fog, so fog early on pushes
     later stretches into later hours. Deterministic: no estimate feeds back into itself.
     tH = hours past times[k0] now. Returns {hour: [per point], left: hours to the end}. */
  function forward(result, k0, tH, curKm, actual) {
    const pts = result.points, T = result.times.length, f = paceFactor(pts, actual);
    const hour = new Array(pts.length).fill(null);
    let acc = 0;
    pts.forEach((p, j) => {
      const s0 = j ? (pts[j - 1].km + p.km) / 2 : 0, e0 = j < pts.length - 1 ? (p.km + pts[j + 1].km) / 2 : p.km;
      const h = Math.min(T - 1, Math.max(0, k0 + Math.round(tH + acc)));
      hour[j] = h;
      const s = Math.max(s0, curKm);
      if (e0 <= s) return;
      const band = result.bands[j][h], base = routeEtaAt(pts, e0) - routeEtaAt(pts, s);
      const fogV = band === 0 ? STOP_KMH : band <= FOG_ZONE_MAX_BAND ? result.safe_kmh[j][h] : null;
      acc += f * (fogV ? Math.max(base, (e0 - s) / fogV) : base);
    });
    return { hour, left: acc };
  }

  /* Hours from now to the end of the route, slowing for fog at the hour you reach it. */
  function etaHours(result, k0, startFrac, elapsedH, curKm, actual) {
    return forward(result, k0, startFrac + elapsedH, curKm, actual).left;
  }

  /* Fog zones ahead: runs of forecast points in moderate fog or worse at the hour you reach them.
     startFrac = hours past hour k0 when the ride started; elapsedH = ride time so far.
     Each zone has parts: [{startKm, endKm, band}] per forecast point, for drawing. */
  function zones(result, k0, startFrac, elapsedH, curKm, actual) {
    const pts = result.points, out = [];
    const { hour } = forward(result, k0, startFrac + elapsedH, curKm, actual);
    let cur = null;
    pts.forEach((p, i) => {
      const h = hour[i];
      const band = result.bands[i][h], safe = result.safe_kmh[i][h];
      if (band <= FOG_ZONE_MAX_BAND) {
        const prev = pts[i - 1], next = pts[i + 1];
        const start = prev ? (prev.km + p.km) / 2 : 0, end = next ? (p.km + next.km) / 2 : p.km;
        const part = { startKm: start, endKm: end, band };
        // an under-50 m stretch ("consider stopping") is its own zone: it gets its own warnings ahead,
        // and the stretches around it keep their safe speed instead of a 15 km/h crawl
        if (cur && (band === 0) !== cur.stop) cur = null;
        if (!cur) {
          cur = { id: i, startKm: start, endKm: end, band, safe: band === 0 ? null : safe, stop: band === 0, parts: [part] };
          out.push(cur);
        } else {
          cur.parts.push(part);
          cur.endKm = end;
          cur.band = Math.min(cur.band, band);
          if (band !== 0) cur.safe = cur.safe == null ? safe : Math.min(cur.safe, safe);
        }
      } else {
        cur = null;
      }
    });
    return out;
  }

  /* Decides what to say. Each line is said at most once per zone. */
  class Announcer {
    constructor() { this.said = new Set(); this.offRoute = false; this.known = []; }

    /* Zones are recomputed as arrival times shift, so their first point (and id) can
       change mid-ride. A zone overlapping one we've seen is the same zone. */
    key(z) {
      // an under-50 m stretch and the fog around it are separate zones, each warned on its own
      let k = this.known.find((x) => !!x.stop === !!z.stop && z.startKm < x.endKm && z.endKm > x.startKm);
      if (!k) {
        k = { key: `z${this.known.length}`, startKm: z.startKm, endKm: z.endKm, stop: !!z.stop };
        this.known.push(k);
      }
      k.startKm = Math.min(k.startKm, z.startKm);
      k.endKm = Math.max(k.endKm, z.endKm);
      return k.key;
    }

    has(key) { return this.said.has(key); }
    mark(key) { this.said.add(key); }

    /* Returns [{kind, zone, km}] to say now (usually 0 or 1 items). */
    update(curKm, zoneList) {
      const say = [];
      // zones we entered that are no longer in the list (fog cleared) still get "leave" once we pass them
      for (const k of this.known) {
        if (curKm >= k.endKm && this.has(`${k.key}:enter`) && !this.has(`${k.key}:leave`) && !zoneList.some((z) => this.key(z) === k.key)) {
          this.mark(`${k.key}:leave`);
          say.push({ kind: "leave", zone: { ...k, id: k.key } });
        }
      }
      for (const z0 of zoneList) {
        const z = { ...z0, id: this.key(z0) };
        const inside = curKm >= z.startKm && curKm < z.endKm;
        if (curKm >= z.endKm) {
          if (this.has(`${z.id}:enter`) && !this.has(`${z.id}:leave`)) {
            this.mark(`${z.id}:leave`);
            // fog goes on in the next zone (it says "entering"): no "fog zone ended" in between
            if (!zoneList.some((o) => o !== z0 && Math.abs(o.startKm - z.endKm) < 0.5)) say.push({ kind: "leave", zone: z });
          }
          continue;
        }
        if (inside) {
          if (!this.has(`${z.id}:enter`)) {
            this.mark(`${z.id}:enter`);
            THRESHOLDS_KM.forEach((t) => this.mark(`${z.id}:${t}`));
            say.push({ kind: "enter", zone: z });
          }
          continue;
        }
        const d = z.startKm - curKm;
        const due = THRESHOLDS_KM.filter((t) => d <= t && !this.has(`${z.id}:${t}`));
        if (due.length) {
          // one line for the nearest threshold crossed; the larger ones are then done too
          THRESHOLDS_KM.filter((t) => t >= Math.min(...due)).forEach((t) => this.mark(`${z.id}:${t}`));
          say.push({ kind: "approach", zone: z, km: Math.max(1, Math.round(d)) });
        }
        break; // only the next zone ahead is announced
      }
      return say;
    }

    /* Off-route: warn once per excursion, after `need` consecutive far fixes. */
    offRouteCheck(offM, accuracyM, state, need = 3) {
      const far = offM > Math.max(100, accuracyM || 0);
      state.farCount = far ? (state.farCount || 0) + 1 : 0;
      if (!far) {
        this.offRoute = false;
        return false;
      }
      if (state.farCount >= need && !this.offRoute) {
        this.offRoute = true;
        return true;
      }
      return false;
    }
  }

  /* Fake GPS: drives the route at the route's speed, slowing to the safe speed inside fog
     zones. Each tick advances `tickSimS` seconds of ride time (at 30x, 30 s per real second). */
  class Simulator {
    constructor(route, result, zoneFn, startKm = 0) {
      this.route = route;
      this.result = result;
      this.zoneFn = zoneFn; // () => current zones
      this.km = startKm;
      this.t = 0; // ride seconds
    }

    /* limitKm: drive no further than this (a stop); the clock still runs while standing there. */
    tick(tickSimS = 30, limitKm = Infinity) {
      let v = plannedSpeedAt(this.result.points, this.zoneFn(), this.km);
      const to = Math.min(this.route.total, limitKm, this.km + (v * tickSimS) / 3600);
      if (to <= this.km + 1e-6) v = 0;
      this.km = Math.max(this.km, to);
      this.t += tickSimS;
      const [lat, lon] = pointAt(this.route, this.km);
      return { coords: { latitude: lat, longitude: lon, speed: v / 3.6, accuracy: 5 }, simT: this.t, done: this.km >= this.route.total - 0.01 };
    }

    /* Jump ahead to km (no faster than the planned speed would get there: the clock moves on too). */
    jump(km) {
      const to = Math.min(this.route.total, Math.max(this.km, km));
      const v = Math.max(20, plannedSpeedAt(this.result.points, this.zoneFn(), this.km));
      this.t += ((to - this.km) / v) * 3600;
      this.km = to;
    }
  }

  /* Where a demo ride should start so that, driving at the planned speed (zones recomputed as
     the clock runs, like the real ride), the first "very dense fog in 10 km" warning comes about
     `afterKm` into the ride. Returns {km, warnAfter}, or null if no stretch under 50 m comes up
     with a warning first. */
  function demoStart(result, k0, afterKm = 5, stepKm = 2.5) {
    const total = result.points[result.points.length - 1].km;
    // drive from s like the demo does: the clock starts at the first fix, lagS of ride after
    // the start; zones recomputed every 2 minutes. Returns km driven when warned, or null.
    const run = (s, lagS) => {
      const v0 = plannedSpeedAt(result.points, zones(result, k0, 0, 0, s, null), s);
      const s1 = s + (v0 * lagS) / 3600;
      let zs = zones(result, k0, 0, 0, s1, null), km = s1, h = 0, planH = 0;
      for (let i = 0; i < 400 && km < total; i++) {
        const z = zs.find((x) => x.stop && x.endKm > km);
        if (z && km >= z.startKm) return null; // drove into it without a warning
        if (z && z.startKm - km <= 10) return km - s;
        const v = plannedSpeedAt(result.points, zs, km);
        const to = Math.min(total, km + v / 30);
        planH += plannedHours(result.points, zs, km, to);
        km = to; h += 1 / 30;
        zs = zones(result, k0, 0, h, km, { startKm: s1, km: km - s1, hours: h, planH });
      }
      return null;
    };
    let best = null;
    for (let s = 0; s < total - 15; s += stepKm) {
      const w = [24, 12, 48].map((lag) => run(s, lag)); // demo speeds 120x, 60x and a slow first frame
      if (w.some((x) => x == null || x < 2 || x > afterKm + 7) || Math.max(...w) - Math.min(...w) > 2) continue;
      if (!best || Math.abs(w[0] - afterKm) < Math.abs(best.w - afterKm)) best = { s, w: w[0] };
    }
    return best ? { km: best.s, warnAfter: best.w } : null;
  }

  /* Turns along the road, from its shape alone (the route carries no turn list): where the
     heading 200 m before a point and 200 m after it differ by 30° or more. Nearby candidates
     (a junction, a roundabout, an interchange loop) merge into one, the sharpest. Returns [{km, dir}] with dir
     "slight_left" | "left" | "sharp_left" (and the same for right), km from the start. */
  const TURN_MIN_DEG = 30, TURN_ARM_KM = 0.2, TURN_MERGE_KM = 0.7;
  function bearing(a, b) {
    const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
    const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
    return (Math.atan2(y, x) * 180) / Math.PI;
  }
  function turns(route) {
    const { path, cum, total } = route;
    const raw = [];
    for (let i = 1; i < path.length - 1; i++) {
      const km = cum[i];
      if (km < TURN_ARM_KM || km > total - TURN_ARM_KM / 2) continue;
      const a = pointAt(route, km - TURN_ARM_KM), b = pointAt(route, Math.min(total, km + TURN_ARM_KM));
      let d = bearing(path[i], b) - bearing(a, path[i]);
      d = ((d + 540) % 360) - 180; // -180..180, positive = right
      if (Math.abs(d) >= TURN_MIN_DEG) raw.push({ km, deg: d });
    }
    const out = [];
    for (const c of raw) {
      const last = out[out.length - 1];
      if (last && c.km - last.km < TURN_MERGE_KM && Math.sign(c.deg) === Math.sign(last.deg)) {
        if (Math.abs(c.deg) > Math.abs(last.deg)) { last.deg = c.deg; last.km = c.km; }
      } else out.push({ ...c });
    }
    return out.map(({ km, deg }) => {
      const a = Math.abs(deg), side = deg > 0 ? "right" : "left";
      return { km, dir: a < 50 ? `slight_${side}` : a < 135 ? side : `sharp_${side}` };
    });
  }

  const api = {
    turns,
    demoStart,
    haversineKm, prepareRoute, snap, pointAt, slice, headingAt, routeEtaAt, routeSpeedAt, plannedSpeedAt, plannedHours,
    remainingHours, etaHours, zones, Announcer, Simulator, CLEAR, THRESHOLDS_KM, STOP_KMH,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RideCore = api;
})(typeof window !== "undefined" ? window : globalThis);
