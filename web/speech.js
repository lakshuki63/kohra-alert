/* One speech queue for the whole site. Every spoken line (browser voice or a Polly clip) goes through
   Kohra.speak(text, { priority, lang, tag, audio }) so two voices never overlap.
     priority "warning" (fog zone, black ice, check-in) plays before "answer" (Ask Kohra) and interrupts
       an answer that is playing; warnings never interrupt each other, they wait their turn.
     A new answer replaces any answer still queued or playing.
     lang "en" | "hi" (default: the site language). tag lets a feature cancel only its own lines.
     audio: optional async () => url of a clip (Polly); if it fails, the browser voice says the text.
   Kohra.speech.stop() (End ride), .setMuted(bool) (mute button), .cancel(tag), .busy.
   This is the only file that calls speechSynthesis.cancel(). Pure factory: tests/speech.test.js runs it in Node. */
(function (root) {
  const LANG = { en: "en-IN", hi: "hi-IN" };
  const RANK = { warning: 0, answer: 1 };

  function createSpeech(env) {
    const synth = env.synth || null;
    const getLang = env.lang || (() => "en");
    const makeAudio = env.makeAudio || null;
    const makeUtterance = env.makeUtterance;
    const now = env.now || (() => Date.now());
    const setT = env.setTimeout || setTimeout;
    const clearT = env.clearTimeout || clearTimeout;
    const clipWait = env.clipWaitMs ?? 5000;

    const queue = [];
    let current = null; // { item, token, stop }
    let token = 0;
    let muted = false;
    let held = false; // hold(true): only answers play; warnings wait in the queue (the assistant is talking)
    const listeners = new Set();
    const notify = () => listeners.forEach((fn) => { try { fn(api.busy); } catch (_) { /* never breaks speech */ } });

    function voiceFor(code) {
      const voices = synth?.getVoices?.() || [];
      return voices.find((v) => v.lang === code) || voices.find((v) => v.lang.startsWith(code.slice(0, 2))) || null;
    }

    function finish(t) {
      if (!current || current.token !== t) return;
      clearT(current.timer);
      current = null;
      next();
    }

    function sayWithVoice(item, t) {
      if (!synth || !makeUtterance) return finish(t);
      const u = makeUtterance(item.text);
      u.lang = LANG[item.lang] || LANG.en;
      const v = voiceFor(u.lang);
      if (v) u.voice = v;
      u.rate = 1;
      u.onend = () => finish(t);
      u.onerror = () => finish(t);
      // Some browsers never fire onend: give up waiting after a generous estimate.
      current.timer = setT(() => finish(t), 4000 + item.text.length * 120);
      synth.speak(u);
    }

    async function play(item, t) {
      if (item.audio && makeAudio) {
        try {
          // A slow clip must not hold the answer up: after CLIP_WAIT_MS the browser voice says it.
          const url = await Promise.race([item.audio(), new Promise((_, no) => setT(() => no(new Error("slow")), clipWait))]);
          if (!current || current.token !== t) return; // interrupted while fetching
          const a = makeAudio(url);
          current.stop = () => { try { a.pause(); } catch (_) { /* gone */ } };
          await new Promise((resolve, reject) => {
            a.onended = resolve;
            a.onerror = reject;
            Promise.resolve(a.play()).catch(reject);
          });
          return finish(t);
        } catch (_) {
          if (!current || current.token !== t) return;
          current.stop = null; // no clip, no network or autoplay blocked: the browser voice
        }
      }
      sayWithVoice(item, t);
    }

    function next() {
      if (current || muted || !queue.length) return notify();
      const at = held ? queue.findIndex((q) => q.priority === "answer") : 0;
      if (at < 0) return notify();
      const item = queue.splice(at, 1)[0];
      current = { item, token: ++token, stop: null, timer: null, started: now() };
      notify();
      play(item, current.token);
    }

    function haltCurrent() {
      if (!current) return;
      clearT(current.timer);
      current.stop?.();
      current = null;
      synth?.cancel?.();
    }

    function speak(text, opts = {}) {
      text = String(text || "").trim();
      if (!text || muted) return false;
      const item = {
        text,
        priority: opts.priority === "answer" ? "answer" : "warning",
        lang: opts.lang || getLang(),
        tag: opts.tag || null,
        audio: opts.audio || null,
      };
      if (item.priority === "answer") {
        // A new answer replaces the old one, queued or playing.
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].priority === "answer") queue.splice(i, 1);
        if (current?.item.priority === "answer") haltCurrent();
      } else if (current?.item.priority === "answer" && !held) {
        haltCurrent(); // a warning interrupts an answer; the answer is dropped, not repeated
      }
      // Insert after every item of the same or higher priority (FIFO within a priority).
      let at = queue.length;
      while (at > 0 && RANK[queue[at - 1].priority] > RANK[item.priority]) at--;
      queue.splice(at, 0, item);
      next();
      return true;
    }

    function stop() {
      queue.length = 0;
      haltCurrent();
      notify();
    }

    function cancel(tag) {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].tag === tag) queue.splice(i, 1);
      if (current?.item.tag === tag) { haltCurrent(); next(); } else notify();
    }

    /* While the assistant listens, thinks and answers: a warning that is playing stops and waits at
       the front of the queue, new warnings wait too, and answers play. hold(false) plays them. */
    function hold(on) {
      on = !!on;
      if (on === held) return;
      held = on;
      if (held && current && current.item.priority !== "answer") {
        const item = current.item;
        haltCurrent();
        queue.unshift(item);
      }
      next();
    }

    function setMuted(on) {
      muted = !!on;
      if (muted) stop();
      else next();
    }

    const api = {
      speak, stop, cancel, setMuted, hold,
      get held() { return held; },
      get muted() { return muted; },
      get busy() { return !!current || queue.length > 0; },
      get current() { return current ? { ...current.item, audio: !!current.item.audio } : null; },
      get pending() { return queue.map((q) => q.text); },
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
    return api;
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { createSpeech };
  if (root && root.Kohra) {
    const speech = createSpeech({
      synth: root.speechSynthesis || null,
      makeUtterance: root.SpeechSynthesisUtterance ? (text) => new root.SpeechSynthesisUtterance(text) : null,
      makeAudio: root.Audio ? (url) => new root.Audio(url) : null,
      lang: () => root.Kohra.state.lang,
    });
    root.Kohra.speech = speech;
    root.Kohra.speak = speech.speak;
    root.speechSynthesis?.addEventListener?.("voiceschanged", () => {}); // loads voices early on Chrome
  }
})(typeof window !== "undefined" ? window : null);
