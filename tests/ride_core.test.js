// Run: node --test tests/  (also run by tests/test_ride_js.py)
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../web/ride-core.js");

// A straight road going south from 28.5N: ~1.11 km per 0.01 degree, 100 km long.
const path = Array.from({ length: 91 }, (_, i) => [28.5 - i * 0.01, 77.4]);
const route = C.prepareRoute(path);
// forecast points every 10 km, 60 km/h, 4 hours of forecast
const points = Array.from({ length: 11 }, (_, i) => ({ km: +(route.total * i / 10).toFixed(3), eta_h: (route.total * i / 10) / 60 }));
function result(bandAt) {
  const T = 6;
  return {
    points, times: Array.from({ length: T }, (_, h) => `2025-01-11T${String(6 + h).padStart(2, "0")}:00`),
    bands: points.map((p, i) => Array.from({ length: T }, (_, h) => bandAt(i, h))),
    safe_kmh: points.map((p, i) => Array.from({ length: T }, (_, h) => [10, 30, 75, 100, 100][bandAt(i, h)])),
  };
}

test("route length and snapping", () => {
  assert.ok(Math.abs(route.total - 100.1) < 0.5);
  const s = C.snap(route, 28.45, 77.4 + 0.002, null); // ~5.6 km along, ~196 m east
  assert.ok(Math.abs(s.km - 5.56) < 0.05, s.km);
  assert.ok(Math.abs(s.offM - 196) < 5, s.offM);
  const again = C.snap(route, 28.0, 77.4, s.index); // far from the hint: full search still finds it
  assert.ok(Math.abs(again.km - 55.6) < 0.1 && again.offM < 1);
  const [lat, lon] = C.pointAt(route, 55.6);
  assert.ok(Math.abs(lat - 28.0) < 0.001 && lon === 77.4);
});

test("fog zones use the hour you reach each point", () => {
  // points 4-6 foggy (dense) only from hour 1 on; at 60 km/h you reach km 40 after ~0.67 h
  const r = result((i, h) => (i >= 4 && i <= 6 && h >= 1 ? 1 : 4));
  const z = C.zones(r, 0, 0, 0, 0, null);
  assert.equal(z.length, 1);
  assert.equal(z[0].band, 1);
  assert.equal(z[0].safe, 30);
  assert.ok(Math.abs(z[0].startKm - 35) < 0.2 && Math.abs(z[0].endKm - 65) < 0.2);
  // leaving 1 hour earlier (hour index 0 for the first ~20 minutes only): the start of the zone is reached at h=1 anyway
  const none = C.zones(result((i, h) => (i >= 4 && i <= 6 && h === 0 ? 1 : 4)), 0, 0, 0, 0, null);
  assert.equal(none.length, 0);
});

test("very dense stretch is its own stop zone; the fog either side keeps its safe speed", () => {
  const r = result((i) => (i === 3 ? 2 : i === 4 ? 0 : i === 5 ? 1 : 4));
  const [a, z, b] = C.zones(r, 0, 0, 0, 0, null);
  assert.ok(z.stop && !a.stop && !b.stop);
  assert.equal(z.band, 0);
  assert.equal(a.safe, 75);
  assert.equal(b.safe, 30);
});

test("ETA scales the route estimate by your pace so far", () => {
  const routeH = C.remainingHours(points, 0, 50, null);
  assert.ok(Math.abs(routeH - 50 / 60) < 0.01);
  // 30 km driven in 0.75 h where the route expected 0.5 h: pace 1.5, full 70 % weight
  const slow = C.remainingHours(points, 30, 80, { startKm: 0, km: 30, hours: 0.75 });
  assert.ok(Math.abs(slow - (50 / 60) * (0.7 * 1.5 + 0.3)) < 0.01, slow);
  // too little distance: route estimate only
  assert.equal(C.remainingHours(points, 1, 51, { startKm: 0, km: 1, hours: 0.05 }), C.remainingHours(points, 1, 51, null));
});

test("a slow start does not balloon the ETA for a long trip", () => {
  // the report: 400 km to go, but the first 3 km took 18 minutes (town, a stop)
  const long = Array.from({ length: 41 }, (_, i) => ({ km: i * 10.075, eta_h: (i * 10.075) / 82 }));
  const left = C.remainingHours(long, 3, 403, { startKm: 0, km: 3, hours: 0.3 });
  const routeLeft = 400 / 82;
  assert.ok(left < routeLeft * 1.2, `${left} h vs route ${routeLeft} h`); // pace is capped and barely weighted yet
  // the old rule (average speed 10 km/h, weight 0.42) gave ~19.6 h here
});

test("announcer speaks each threshold once, then enter and leave", () => {
  const a = new C.Announcer();
  const z = [{ id: 4, startKm: 35, endKm: 65, band: 1, safe: 30, stop: false }];
  const said = [];
  for (let km = 0; km <= 70; km += 0.5) for (const s of a.update(km, z)) said.push([s.kind, s.km ?? null, km]);
  assert.deepEqual(said.map((s) => s.slice(0, 2)), [["approach", 10], ["approach", 5], ["approach", 2], ["enter", null], ["leave", null]]);
  assert.deepEqual(said.map((s) => s[2]), [25, 30, 33, 35, 65]);
  // nothing again on a second pass
  for (let km = 0; km <= 70; km += 0.5) assert.deepEqual(a.update(km, z), []);
});

test("starting close to a zone says one line, not three", () => {
  const a = new C.Announcer();
  const z = [{ id: 1, startKm: 3, endKm: 6, band: 2, safe: 75, stop: false }];
  const first = a.update(0, z);
  assert.equal(first.length, 1);
  assert.equal(first[0].km, 3);
  assert.deepEqual(a.update(1.5, z).map((s) => s.km), [2]); // the 2 km line is still due
});

test("off-route warns once per excursion, after 3 far fixes", () => {
  const a = new C.Announcer(), st = {};
  assert.equal(a.offRouteCheck(400, 10, st), false);
  assert.equal(a.offRouteCheck(400, 10, st), false);
  assert.equal(a.offRouteCheck(400, 10, st), true);
  assert.equal(a.offRouteCheck(500, 10, st), false);
  assert.equal(a.offRouteCheck(20, 10, st), false); // back on route
  a.offRouteCheck(400, 10, st); a.offRouteCheck(400, 10, st);
  assert.equal(a.offRouteCheck(400, 10, st), true); // a new excursion warns again
  assert.equal(a.offRouteCheck(150, 300, {}), false); // poor GPS accuracy is not "off route"
});

test("simulator drives the whole route and slows in fog", () => {
  const r = result((i) => (i >= 4 && i <= 6 ? 1 : 4));
  const sim = new C.Simulator(route, r, () => C.zones(r, 0, 0, 0, 0, null));
  let fix, speeds = [];
  for (let n = 0; n < 1000 && !(fix && fix.done); n++) {
    fix = sim.tick(30);
    speeds.push([sim.km, fix.coords.speed * 3.6]);
  }
  assert.ok(fix.done);
  const inFog = speeds.filter(([km]) => km > 40 && km < 60).map(([, v]) => v);
  assert.ok(inFog.length && inFog.every((v) => v <= 30.001), inFog);
  const outside = speeds.filter(([km]) => km < 30).map(([, v]) => v);
  assert.ok(outside.every((v) => Math.abs(v - 60) < 1));
});

test("a zone whose first point changes mid-ride is still announced once", () => {
  const a = new C.Announcer();
  const said = [];
  for (let km = 0; km <= 80; km += 0.5) {
    // as arrival hours shift, the zone grows at its start and gets a new id
    const z = km < 30 ? [{ id: 5, startKm: 45, endKm: 65, band: 1, safe: 30, stop: false }]
      : [{ id: 4, startKm: 35, endKm: 65, band: 1, safe: 30, stop: false }];
    for (const s of a.update(km, z)) said.push(s.kind);
  }
  // at km 30 the zone jumps from 15 km to 5 km away: one "5 km" line, not a late "10 km" one too
  assert.deepEqual(said, ["approach", "approach", "enter", "leave"]);
});

test("leaving a zone that cleared while we were in it is still announced", () => {
  const a = new C.Announcer();
  const z = [{ id: 1, startKm: 10, endKm: 20, band: 1, safe: 30, stop: false }];
  a.update(9, z); a.update(11, z); // entered
  assert.deepEqual(a.update(21, []).map((s) => s.kind), ["leave"]);
  assert.deepEqual(a.update(22, []), []);
});

test("planned time slows to the safe speed in fog zones ahead", () => {
  const z = [{ startKm: 40, endKm: 60, band: 1, safe: 30, stop: false }];
  // 0-40 and 60-100 at 60 km/h, 40-60 at 30 km/h
  const h = C.plannedHours(points, z, 0, route.total);
  assert.ok(Math.abs(h - ((route.total - 20) / 60 + 20 / 30)) < 0.02, h);
  assert.ok(Math.abs(C.remainingHours(points, 0, route.total, null, z) - h) < 1e-9);
  // driving exactly to plan (planH = hours) keeps the estimate: no balloon after a slow fog stretch
  const after = C.remainingHours(points, 60, route.total, { startKm: 0, km: 60, hours: 40 / 60 + 20 / 30, planH: 40 / 60 + 20 / 30 }, z);
  assert.ok(Math.abs(after - (route.total - 60) / 60) < 0.02, after);
});

test("simulated ETA stays put when the ride goes to plan", () => {
  // fog on points 4-6 from hour 1: driving slowly through it must not move the arrival estimate
  const r = result((i, h) => (i >= 4 && i <= 6 && h >= 1 ? 1 : 4));
  let zs = C.zones(r, 0, 0, 0, 0, null);
  const sim = new C.Simulator(route, r, () => zs);
  const first = C.etaHours(r, 0, 0, 0, 0, null);
  assert.ok(first > route.total / 60 + 0.2, first); // the fog slowdown is in the first estimate
  let km = 0, planH = 0, fix;
  while (!(fix && fix.done)) {
    fix = sim.tick(12);
    planH += C.plannedHours(points, zs, km, sim.km);
    km = sim.km;
    const hours = fix.simT / 3600, actual = { startKm: 0, km, hours, planH };
    zs = C.zones(r, 0, 0, hours, km, actual);
    const eta = hours + C.etaHours(r, 0, 0, hours, km, actual);
    assert.ok(Math.abs(eta - first) < 0.1, `${km.toFixed(1)} km: ETA ${eta} h vs ${first} h at the start`);
  }
});

test("fog early on pushes later stretches into later hours", () => {
  // points 1-2 stop-level fog at every hour (15 km/h), points 8-10 dense only from hour 2 on
  const r = result((i, h) => (i === 1 || i === 2 ? 0 : i >= 8 && h >= 2 ? 1 : 4));
  const z = C.zones(r, 0, 0, 0, 0, null);
  assert.equal(z.length, 2, JSON.stringify(z)); // at route pace you'd pass km 80 before hour 2; slowed, you don't
});

test("zone parts, path slices and heading for drawing", () => {
  const r = result((i) => (i === 4 ? 2 : i === 5 ? 0 : 4));
  const [z, zs] = C.zones(r, 0, 0, 0, 0, null);
  assert.deepEqual(z.parts.map((p) => p.band), [2]); // the under-50 m stretch is its own zone
  assert.ok(zs.stop && !z.stop && zs.startKm === z.endKm && z.safe != null);
  const s = C.slice(route, 10, 20);
  assert.ok(s.length > 5 && Math.abs(s[0][0] - C.pointAt(route, 10)[0]) < 1e-9);
  assert.ok(Math.abs(C.headingAt(route, 50) - 180) < 1); // the test road runs due south
});

test("dense fog then an under-50 m stretch: warned ahead of it, no 'zone ended' in between", () => {
  const r = result((i) => (i >= 1 && i <= 3 ? 1 : i === 4 ? 0 : 4));
  const zs = C.zones(r, 0, 0, 0, 0, null);
  assert.equal(zs.length, 2);
  assert.ok(!zs[0].stop && zs[1].stop);
  const a = new C.Announcer();
  const said = [];
  for (let km = 0; km <= zs[1].endKm + 1; km += 0.5) said.push(...a.update(km, zs).map((x) => `${x.kind}:${x.zone.stop ? "stop" : "dense"}`));
  assert.ok(said.includes("approach:stop"), said.join());
  assert.equal(said.filter((x) => x === "leave:dense").length, 0, said.join());
  assert.equal(said.filter((x) => x === "leave:stop").length, 1, said.join());
});

test("simulator stops at limitKm and the clock runs on", () => {
  const r = result(() => 4);
  const sim = new C.Simulator(route, r, () => [], 10);
  const a = sim.tick(600, 12);
  assert.ok(Math.abs(sim.km - 12) < 1e-9 && a.coords.speed > 0);
  const b = sim.tick(600, 12);
  assert.equal(b.coords.speed, 0);
  assert.equal(b.simT, 1200);
});

test("turns come from the road's shape: left, right, slight, and none on a straight road", () => {
  // east 5 km, then north (left) 5 km, then a 40° bend right (keep right), then 50° more to the east (right)
  const pts = [];
  const step = 0.1 / 111; // ~100 m in degrees of latitude
  let lat = 28, lon = 77;
  const kx = Math.cos((28 * Math.PI) / 180);
  const go = (bearingDeg, n) => {
    for (let i = 0; i < n; i++) {
      lat += step * Math.cos((bearingDeg * Math.PI) / 180);
      lon += (step * Math.sin((bearingDeg * Math.PI) / 180)) / kx;
      pts.push([lat, lon]);
    }
  };
  pts.push([lat, lon]);
  go(90, 50); go(0, 50); go(40, 50); go(90, 50);
  const ts = C.turns(C.prepareRoute(pts));
  assert.deepEqual(ts.map((x) => x.dir), ["left", "slight_right", "right"]);
  assert.ok(Math.abs(ts[0].km - 5) < 0.3, JSON.stringify(ts));
  const straight = [];
  for (let i = 0; i <= 100; i++) straight.push([28, 77 + i * 0.001]);
  assert.deepEqual(C.turns(C.prepareRoute(straight)), []);
});
