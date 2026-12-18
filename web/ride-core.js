"use strict";
/* Ride Mode logic with no DOM, GPS or speech, so Node can test it (tests/ride_core.test.js).

   route    = prepareRoute(result.path)        polyline with cumulative km
   snap()   = where on the route a GPS fix is, and how far off it
   zones()  = fog zones ahead, for the hour you will actually reach each point
   Announcer = which voice line to say, at most once per zone per threshold
   Simulator = fake GPS that drives the route at 30x
*/
(function (root) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const CLEAR = 4;
  const FOG_ZONE_MAX_BAND = 2; // moderate (200-500 m) or worse gets a zone; shallow fog only shows on the map
  const THRESHOLDS_KM = [10, 5, 2];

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

  /* Hours from now to reach toKm. Starts from the route's own estimate and scales it by
     your pace so far: how long the stretch you have driven took, against what the route
     expected for that same stretch. (Extrapolating your average speed instead would let
     a slow town start or a fog zone balloon the ETA for the whole trip.)
     actual = {startKm, km travelled, hours elapsed}. Trusted more with distance: 70 % after 30 km. */
  function remainingHours(points, fromKm, toKm, actual) {
    const routeH = Math.max(0, routeEtaAt(points, toKm) - routeEtaAt(points, fromKm));
    if (!actual || actual.km < 2 || actual.hours <= 0) return routeH;
    const expectedH = routeEtaAt(points, actual.startKm + actual.km) - routeEtaAt(points, actual.startKm);
    if (expectedH <= 0) return routeH;
    const pace = Math.min(2.5, Math.max(0.5, actual.hours / expectedH));
    const w = Math.min(0.7, (actual.km / 30) * 0.7);
    return routeH * (w * pace + (1 - w));
  }

  /* Fog zones ahead: runs of forecast points in moderate fog or worse at the hour you reach them.
     startFrac = hours past hour k0 when the ride started; elapsedH = ride time so far. */
  function zones(result, k0, startFrac, elapsedH, curKm, actual) {
    const pts = result.points, T = result.times.length, out = [];
    let cur = null;
    pts.forEach((p, i) => {
      const remH = p.km <= curKm ? 0 : remainingHours(pts, curKm, p.km, actual);
      const h = Math.min(T - 1, Math.max(0, k0 + Math.round(startFrac + elapsedH + remH)));
      const band = result.bands[i][h], safe = result.safe_kmh[i][h];
      if (band <= FOG_ZONE_MAX_BAND) {
        const prev = pts[i - 1], next = pts[i + 1];
        const start = prev ? (prev.km + p.km) / 2 : 0, end = next ? (p.km + next.km) / 2 : p.km;
        if (!cur) {
          cur = { id: i, startKm: start, endKm: end, band, safe: band === 0 ? null : safe, stop: band === 0 };
          out.push(cur);
        } else {
          cur.endKm = end;
          cur.band = Math.min(cur.band, band);
          if (band === 0) cur.stop = true;
          else cur.safe = cur.safe == null ? safe : Math.min(cur.safe, safe);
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
      let k = this.known.find((x) => z.startKm < x.endKm && z.endKm > x.startKm);
      if (!k) {
        k = { key: `z${this.known.length}`, startKm: z.startKm, endKm: z.endKm };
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
            say.push({ kind: "leave", zone: z });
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
     zones. Each tick advances `tickSimS` seconds of ride time (30 s per real second = 30x). */
  class Simulator {
    constructor(route, result, zoneFn) {
      this.route = route;
      this.result = result;
      this.zoneFn = zoneFn; // () => current zones
      this.km = 0;
      this.t = 0; // ride seconds
    }

    tick(tickSimS = 30) {
      let v = Math.min(120, routeSpeedAt(this.result.points, this.km));
      const z = this.zoneFn().find((x) => this.km >= x.startKm && this.km < x.endKm);
      if (z) v = Math.min(v, z.stop ? 15 : z.safe || v);
      this.km = Math.min(this.route.total, this.km + (v * tickSimS) / 3600);
      this.t += tickSimS;
      const [lat, lon] = pointAt(this.route, this.km);
      return { coords: { latitude: lat, longitude: lon, speed: v / 3.6, accuracy: 5 }, simT: this.t, done: this.km >= this.route.total - 0.01 };
    }
  }

  const api = { haversineKm, prepareRoute, snap, pointAt, routeEtaAt, routeSpeedAt, remainingHours, zones, Announcer, Simulator, CLEAR, THRESHOLDS_KM };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RideCore = api;
})(typeof window !== "undefined" ? window : globalThis);
