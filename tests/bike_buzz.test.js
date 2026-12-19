// Run: node --test tests/bike_buzz.test.js  (also run by tests/test_ride_js.py)
// Loads web/features/bike-buzz.js in a sandbox with a fake Kohra and navigator.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "web", "features", "bike-buzz.js"), "utf8");

function load({ vibrate = true } = {}) {
  const handlers = {}, buzzed = [];
  const node = () => ({ hidden: false, className: "", textContent: "", replaceChildren() {}, append() {}, appendChild() {}, prepend() {} });
  const Kohra = {
    state: { result: null, riding: false },
    t: (k) => k,
    on: (name, fn) => { (handlers[name] ||= []).push(fn); },
  };
  const emit = (name, p) => (handlers[name] || []).forEach((fn) => fn(p));
  const navigator = vibrate ? { vibrate: (p) => { buzzed.push(p); return true; } } : {};
  const document = { getElementById: () => node(), createElement: () => node() };
  vm.runInNewContext(SRC, { Kohra, navigator, document });
  return { Kohra, emit, buzzed };
}

const DENSE = [700, 250, 700, 250, 700], SLOW = [180, 120, 180];
// arrays made inside the vm sandbox have another realm's prototype: compare as JSON
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

test("pattern: dense fog and stops long x3, moderate fog short x2, leaving none", () => {
  const { Kohra } = load();
  const p = Kohra.bikeBuzz.pattern;
  same(p({ kind: "approach", zone: { band: 1, safe: 30 } }), DENSE);
  same(p({ kind: "enter", zone: { band: 0, stop: true } }), DENSE);
  same(p({ kind: "pullover", zone: {} }), DENSE);
  same(p({ kind: "approach", zone: { band: 2, safe: 50 } }), SLOW);
  assert.equal(p({ kind: "leave", zone: { band: 1 } }), null);
});

test("buzzes only on a bike", () => {
  const { emit, buzzed } = load();
  emit("ride:start", { vehicle: "car" });
  emit("ride:warning", { kind: "enter", zone: { band: 1 } });
  assert.equal(buzzed.length, 0);
  emit("ride:end", {});
  emit("ride:start", { vehicle: "bike" });
  emit("ride:warning", { kind: "approach", zone: { band: 2 } });
  emit("ride:warning", { kind: "enter", zone: { band: 1 } });
  same(buzzed, [SLOW, DENSE]);
  emit("ride:end", {});
  same(buzzed.at(-1), 0); // stops any buzz still running
});

test("no-op where vibrate is missing", () => {
  const { emit, buzzed } = load({ vibrate: false });
  emit("ride:start", { vehicle: "bike" });
  emit("ride:warning", { kind: "enter", zone: { band: 0, stop: true } });
  emit("ride:end", {});
  assert.equal(buzzed.length, 0);
});
