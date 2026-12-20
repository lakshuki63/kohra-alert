// Run: node --test tests/speech.test.js  (also run by tests/test_ride_js.py)
const test = require("node:test");
const assert = require("node:assert/strict");
const { createSpeech } = require("../web/speech.js");

/* A fake speechSynthesis that records what is audible and fails the test if two lines ever overlap. */
function fakeEnv() {
  const log = [];
  let speaking = null;
  let overlaps = 0;
  const synth = {
    getVoices: () => [],
    speak(u) {
      if (speaking) overlaps++;
      speaking = u;
      log.push(u.text);
    },
    cancel() {
      const u = speaking;
      speaking = null;
      u?.onerror?.({ error: "interrupted" });
    },
    end() { // the current line finishes
      const u = speaking;
      speaking = null;
      u?.onend?.();
    },
    get speaking() { return speaking; },
  };
  const clips = [];
  const makeAudio = (url) => {
    const a = { url, paused: false, play() { if (speaking || clips.some((c) => !c.paused && !c.done)) overlaps++; clips.push(a); log.push(`clip:${url}`); return Promise.resolve(); }, pause() { a.paused = true; } };
    return a;
  };
  const sp = createSpeech({
    synth, makeAudio, lang: () => "en",
    makeUtterance: (text) => ({ text }),
    setTimeout: () => 0, clearTimeout: () => {},
  });
  return { sp, synth, log, clips, overlaps: () => overlaps };
}
const tick = () => new Promise((r) => setImmediate(r));

test("two warnings at once play one after the other, never together", () => {
  const { sp, synth, log, overlaps } = fakeEnv();
  sp.speak("Fog in 5 km", { priority: "warning" });
  sp.speak("Black ice possible", { priority: "warning" });
  assert.deepEqual(log, ["Fog in 5 km"]);
  assert.ok(sp.busy);
  synth.end();
  assert.deepEqual(log, ["Fog in 5 km", "Black ice possible"]);
  synth.end();
  assert.equal(sp.busy, false);
  assert.equal(overlaps(), 0);
});

test("a warning interrupts an answer; an answer waits for warnings", () => {
  const { sp, synth, log, overlaps } = fakeEnv();
  sp.speak("The road is clear until Agra", { priority: "answer" });
  sp.speak("Dense fog ahead, slow to 30", { priority: "warning" });
  assert.equal(sp.current.text, "Dense fog ahead, slow to 30");
  sp.speak("Second answer", { priority: "answer" });
  sp.speak("Check-in: are you okay?", { priority: "warning" });
  assert.deepEqual(sp.pending, ["Check-in: are you okay?", "Second answer"]);
  synth.end();
  synth.end();
  synth.end();
  assert.deepEqual(log, ["The road is clear until Agra", "Dense fog ahead, slow to 30", "Check-in: are you okay?", "Second answer"]);
  assert.equal(overlaps(), 0);
});

test("a new answer replaces the old answer; mute and stop clear everything", () => {
  const { sp, synth, log } = fakeEnv();
  sp.speak("old", { priority: "answer" });
  sp.speak("new", { priority: "answer" });
  assert.equal(sp.current.text, "new");
  sp.speak("warn", { priority: "warning" });
  sp.speak("warn 2", { priority: "warning" });
  sp.stop();
  assert.equal(sp.busy, false);
  assert.equal(synth.speaking, null);
  sp.setMuted(true);
  assert.equal(sp.speak("ignored"), false);
  sp.setMuted(false);
  sp.speak("back");
  assert.deepEqual(log, ["old", "new", "warn", "back"]);
});

test("cancel(tag) removes only that feature's lines", () => {
  const { sp, synth, log } = fakeEnv();
  sp.speak("check-in question", { tag: "sa" });
  sp.speak("fog warning", { tag: "ride" });
  sp.cancel("sa");
  assert.equal(sp.current.text, "fog warning");
  synth.end();
  assert.equal(sp.busy, false);
  assert.deepEqual(log, ["check-in question", "fog warning"]);
});

test("a Polly clip is queued like a voice line, and falls back to the voice if it fails", async () => {
  const { sp, synth, log, clips, overlaps } = fakeEnv();
  sp.speak("Fog ahead", { priority: "warning" });
  sp.speak("Answer", { priority: "answer", audio: async () => "polly.mp3" });
  await tick();
  assert.deepEqual(log, ["Fog ahead"]); // the clip waits
  synth.end();
  await tick();
  assert.deepEqual(log, ["Fog ahead", "clip:polly.mp3"]);
  clips[0].done = true;
  clips[0].onended();
  await tick();
  sp.speak("Answer 2", { priority: "answer", audio: async () => { throw new Error("no network"); } });
  await tick();
  assert.deepEqual(log, ["Fog ahead", "clip:polly.mp3", "Answer 2"]);
  assert.equal(overlaps(), 0);
});

test("while the assistant is busy (hold), warnings wait and the answer plays alone", () => {
  const { sp, synth, log, overlaps } = fakeEnv();
  sp.speak("Fog ends in 20 kilometres", { priority: "warning" });
  sp.hold(true); // you tapped the assistant: the line stops and waits
  assert.equal(sp.current, null);
  sp.speak("In 1 kilometre, turn left", { priority: "warning" });
  assert.equal(sp.current, null);
  sp.speak("The fog lifts by 10", { priority: "answer" });
  assert.equal(sp.current.text, "The fog lifts by 10");
  sp.speak("Turn left now", { priority: "warning" }); // does not cut the answer
  assert.equal(sp.current.text, "The fog lifts by 10");
  synth.end();
  assert.equal(sp.current, null);
  sp.hold(false);
  synth.end();
  synth.end();
  assert.deepEqual(log, ["Fog ends in 20 kilometres", "The fog lifts by 10", "Fog ends in 20 kilometres", "In 1 kilometre, turn left", "Turn left now"]);
  assert.equal(overlaps(), 0);
});
