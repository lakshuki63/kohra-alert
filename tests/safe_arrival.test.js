// Run: node --test tests/  (also run by tests/test_safe_arrival.py)
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCheckin, YES } = require("../web/features/safe-arrival.js");

const MIN = 60e3;
const mk = (o) => createCheckin({ enabled: true, ...o });

test("hard impact starts the check-in; a bump does not", () => {
  const c = mk();
  assert.equal(c.motion(1.0, 0), null);
  assert.equal(c.motion(3.2, 1000), null); // pothole
  assert.equal(c.state, "idle");
  assert.equal(c.motion(4.6, 2000), "ask");
  assert.equal(c.state, "asking");
  assert.equal(c.reason, "impact");
});

test("a second spike while asking does not restart the countdown", () => {
  const c = mk();
  c.motion(6, 0);
  assert.equal(c.motion(8, 30e3), null);
  assert.equal(c.remainingMs(30e3), 30e3);
});

test("stationary more than 10 minutes inside fog asks", () => {
  const c = mk();
  const at = (t, o = {}) => c.position({ speed: 0, km: 50, inFog: true, ...o }, t);
  assert.equal(at(0), null);
  assert.equal(at(9 * MIN), null);
  assert.equal(at(10 * MIN), "ask");
  assert.equal(c.reason, "still_fog");
});

test("stopped outside fog never asks", () => {
  const c = mk();
  for (let t = 0; t <= 30 * MIN; t += MIN) assert.equal(c.position({ speed: 0, km: 50, inFog: false }, t), null);
  assert.equal(c.state, "idle");
});

test("moving, or leaving the fog, resets the stillness timer", () => {
  const c = mk();
  c.position({ speed: 0, km: 50, inFog: true }, 0);
  c.position({ speed: 25, km: 50.4, inFog: true }, 8 * MIN); // drove on
  assert.equal(c.position({ speed: 0, km: 50.4, inFog: true }, 9 * MIN), null); // clock restarts here
  assert.equal(c.position({ speed: 0, km: 50.4, inFog: true }, 18 * MIN), null);
  assert.equal(c.position({ speed: 0, km: 50.4, inFog: true }, 19 * MIN), "ask");
  const d = mk();
  d.position({ speed: 0, km: 50, inFog: true }, 0);
  d.position({ speed: 0, km: 50, inFog: false }, 6 * MIN); // out of the zone
  assert.equal(d.position({ speed: 0, km: 50, inFog: true }, 12 * MIN), null);
});

test("slow creep along the road counts as moving; a GPS speed of null counts as stopped", () => {
  const c = mk();
  c.position({ speed: null, km: 10, inFog: true }, 0);
  assert.equal(c.position({ speed: null, km: 10.02, inFog: true }, 10 * MIN), "ask");
  const d = mk();
  d.position({ speed: 2, km: 10, inFog: true }, 0);
  assert.equal(d.position({ speed: 2, km: 10.6, inFog: true }, 11 * MIN), null); // 600 m in 11 min: crawling in traffic
});

test("answering cancels, and the same trigger stays quiet for a while", () => {
  const c = mk();
  c.motion(5, 0);
  assert.equal(c.respond(10e3), "cancelled");
  assert.equal(c.state, "idle");
  assert.equal(c.tick(70e3), null); // the old deadline must not fire
  assert.equal(c.motion(5, 20e3), null); // still in the quiet period
  assert.equal(c.motion(5, 3 * MIN), "ask");
});

test("no answer in 60 s times out exactly once", () => {
  const c = mk();
  c.motion(5, 1000);
  assert.equal(c.tick(30e3), null);
  assert.equal(c.remainingMs(31e3), 30e3);
  assert.equal(c.tick(61e3 - 1), null);
  assert.equal(c.tick(61e3), "timeout");
  assert.equal(c.tick(90e3), null);
  assert.equal(c.respond(95e3), null); // too late to cancel: the email is on its way
  assert.equal(c.motion(9, 100e3), null); // and no second email from the same incident
  c.reset(120e3);
  assert.equal(c.motion(9, 120e3 + 3 * MIN), "ask");
});

test("off switch: nothing triggers, and turning it off mid-question cancels it", () => {
  const c = createCheckin({ enabled: false });
  assert.equal(c.motion(20, 0), null);
  c.position({ speed: 0, km: 1, inFog: true }, 0);
  assert.equal(c.position({ speed: 0, km: 1, inFog: true }, 20 * MIN), null);
  c.setEnabled(true);
  c.motion(20, 0);
  c.setEnabled(false);
  assert.equal(c.state, "idle");
  assert.equal(c.tick(2 * MIN), null);
});

test("spoken answers: English and Hindi yes, not no", () => {
  for (const s of ["yes", "Yeah I'm fine", "ok", "haan", "हाँ", "हां मैं ठीक हूँ", "theek hai"]) assert.ok(YES.test(s), s);
  for (const s of ["no", "help", "नहीं", "nahi"]) assert.ok(!YES.test(s), s);
});
