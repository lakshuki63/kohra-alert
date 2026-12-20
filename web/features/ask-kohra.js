/* Ask Kohra: ask about fog and speed on this ride, by voice or text, and hear the answer.
   Lives in #ride-extras. Safety: typing works only while stopped (speed under 5 km/h). While moving,
   one tap on the mic asks by voice: the answer is spoken only, at most 2 short sentences, and the
   screen just says "Keep your eyes on the road". */
(() => {
  const MAX_ASK_KMH = 5;
  const t = Kohra.t;
  const box = document.getElementById("ride-extras");
  if (!box) return;

  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `features/ask-kohra.css?v=${new URL(document.currentScript?.src || location.href).searchParams.get("v") || ""}`;
  document.head.appendChild(link);

  const ride = { km: null, speed: null, zone: null, inside: false };
  let busy = false;

  const el = document.createElement("section");
  el.className = "ak";
  el.innerHTML = `
    <h3 class="ak-title"></h3>
    <div class="ak-row">
      <button type="button" class="ride-btn ak-mic" aria-live="polite"></button>
      <form class="ak-form">
        <input class="ak-text" type="text" maxlength="300" autocomplete="off" enterkeyhint="send">
        <button type="submit" class="ride-btn ak-send"></button>
      </form>
    </div>
    <p class="ak-status" role="status"></p>
    <p class="ak-answer" aria-live="polite"></p>
    <p class="ak-source"></p>`;
  box.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const mic = $(".ak-mic"), form = $(".ak-form"), input = $(".ak-text"), sendBtn = $(".ak-send");
  const title = $(".ak-title"), status = $(".ak-status"), answerEl = $(".ak-answer"), sourceEl = $(".ak-source");

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;

  // Speed null means the GPS gives no speed (desktop, demo pauses): treat that as stopped.
  const moving = () => ride.speed != null && ride.speed >= MAX_ASK_KMH;
  const langCode = () => (Kohra.state.lang === "hi" ? "hi-IN" : "en-IN");

  function render() {
    title.textContent = t("ak_title");
    // Moving: no text box at all, one big tap-to-talk area and the last answer in large text
    el.classList.toggle("ak-moving", moving());
    mic.textContent = rec ? t("ak_listening") : moving() ? t("ak_tap_talk") : t("ak_mic");
    mic.hidden = !Recognition;
    input.placeholder = t("ak_placeholder");
    sendBtn.textContent = t("ak_send");
    input.disabled = sendBtn.disabled = moving() || busy;
    mic.disabled = busy;
    const note = Recognition ? "" : t("ak_moving"); // with a mic, the big Tap to talk button says it all
    if (moving() && !busy && !rec && !status.textContent) status.textContent = note;
    else if (!moving() && [t("ak_moving"), t("ak_moving_voice"), t("ak_eyes")].includes(status.textContent)) status.textContent = "";
  }

  function context() {
    const r = Kohra.state.result;
    if (!r) return null;
    const hi = Kohra.state.lang === "hi";
    const ctx = {
      advice: hi ? r.advice_hi : r.advice,
      distance_km: r.distance_km,
      vehicle: r.vehicle,
      km: ride.km,
      speed_kmh: ride.speed,
    };
    if (r.best) Object.assign(ctx, { best_time: r.best.time, best_risk: r.best.risk });
    const z = ride.zone;
    if (z) {
      const def = r.band_defs?.[z.band];
      ctx.fog_ahead = {
        start_km: z.startKm, end_km: z.endKm, safe_kmh: z.safe, stop: !!z.stop, inside: ride.inside,
        visibility: def ? t(`vb_${def.key}`) : undefined,
      };
      if (ride.inside && z.safe) ctx.safe_kmh_now = z.safe;
    }
    const trip = Kohra.copilot?.trip(); // Kohra Co-pilot (features/copilot.js): lets the API act on this trip
    if (trip) ctx.trip = trip;
    const here = Kohra.copilotHere?.here(); // feature copilot-here: where you are, for the position-aware tools
    if (here) ctx.here = here;
    return ctx;
  }

  /* While you ask (listening, thinking, the answer playing) Ride Mode's own lines wait in the speech
     queue (speech.hold) and the demo pauses, so two voices never mix. Released after 60 s at most. */
  let answering = false, activeTimer = null;
  function setActive(on) {
    clearTimeout(activeTimer);
    if (on) activeTimer = setTimeout(() => { answering = false; setActive(false); }, 60e3);
    if (!!Kohra.askActive === on) return;
    Kohra.askActive = on;
    Kohra.speech.hold(on);
    Kohra.emit("ask:active", on);
  }
  Kohra.speech.onChange(() => {
    if (answering && !Kohra.speech.current) { answering = false; setActive(false); }
  });

  /* Polly voice if the API has it, else the browser's; both go through the site's one speech queue. */
  function say(text, lang = Kohra.state.lang) {
    return Kohra.speak(text, {
      priority: "answer", lang, tag: "ask",
      audio: async () => {
        const out = await Kohra.api("/speak", { text, lang });
        return `data:${out.content_type};base64,${out.audio}`;
      },
    });
  }

  // At most n sentences (". ! ? ।"), for answers heard while moving.
  const firstSentences = (text, n) => text.trim().split(/(?<=[.!?।])\s+/).slice(0, n).join(" ");

  async function ask(text, byVoice = false) {
    text = (text || "").trim().slice(0, 300);
    if (!text) return;
    if (moving() && !byVoice) {
      status.textContent = t("ak_moving");
      say(t("ak_moving"));
      return;
    }
    busy = true;
    setActive(true);
    render();
    status.textContent = t("ak_thinking");
    try {
      const body = { text, lang: Kohra.state.lang };
      const ctx = context();
      if (ctx) body.context = ctx;
      const out = await Kohra.api("/ask", body);
      Kohra.copilot?.act(out.actions);
      input.value = "";
      if (moving()) { // 2 sentences, spoken; shown large so a glance is enough
        const short = firstSentences(out.answer, 2);
        answerEl.textContent = short;
        sourceEl.textContent = "";
        status.textContent = "";
        say(short, out.lang);
        Kohra.emit("ask:answer", { text: out.answer, moving: true });
      } else {
        answerEl.textContent = out.answer;
        Kohra.emit("ask:answer", { text: out.answer, moving: false });
        sourceEl.textContent = t(out.source === "rules" || out.worded_by === "rules" ? "ak_source_rules" : "ak_source_ai");
        status.textContent = "";
        say(out.answer, out.lang); // a question in Devanagari is answered in Hindi
      }
    } catch (e) {
      status.textContent = e?.text || t("ak_error");
    } finally {
      busy = false;
      if (Kohra.speech.current?.tag === "ask") answering = true; // released when the answer ends
      else setActive(false);
      render();
    }
  }

  function listen() {
    if (rec) { rec.stop(); return; }
    if (!Recognition) { status.textContent = t("ak_no_mic"); return; }
    rec = new Recognition();
    rec.lang = langCode();
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let heard = "";
    rec.onresult = (ev) => { heard = ev.results[0]?.[0]?.transcript || ""; };
    rec.onerror = (ev) => {
      status.textContent = ev.error === "not-allowed" || ev.error === "service-not-allowed" ? t("ak_mic_denied") : t("ak_heard_nothing");
    };
    rec.onend = () => {
      rec = null;
      render();
      Kohra.emit("ask:listening", false);
      if (heard) { if (!moving()) input.value = heard; ask(heard, true); }
      else setActive(false);
    };
    status.textContent = "";
    setActive(true); // a line playing now stops and waits, so the mic hears only you
    try { rec.start(); } catch (_) { rec = null; setActive(false); return; }
    Kohra.emit("ask:listening", true);
    render();
  }
  mic.addEventListener("click", listen);

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    ask(input.value);
  });

  Kohra.on("ride:start", () => {
    Object.assign(ride, { km: 0, speed: null, zone: null, inside: false });
    answerEl.textContent = sourceEl.textContent = status.textContent = "";
    render();
  });
  Kohra.on("ride:position", (p) => {
    const was = moving();
    ride.km = p.km;
    ride.speed = p.speed;
    if (moving() !== was) {
      render();
    }
  });
  Kohra.on("ride:fogzone", (z) => {
    ride.zone = z.zone;
    ride.inside = !!z.inside;
  });
  Kohra.on("ride:end", () => {
    rec?.abort();
    answering = false;
    setActive(false);
    Kohra.speech.cancel("ask");
  });
  Kohra.on("lang", render);
  // for features/ask-hands-free.js: tap-to-talk and question chips
  Kohra.askKohra = { listen, ask: (text) => ask(text, false), moving, get listening() { return !!rec; }, get busy() { return busy; }, el };

  // The pinned Mute/End bar covers the bottom of the ride screen: when the hint or the
  // answer changes, scroll it just into view (.ride has scroll-padding-bottom for the bar).
  const reveal = () => { if (!Kohra.riding) return; const n = answerEl.textContent ? answerEl : status; if (n.textContent) n.scrollIntoView({ block: "nearest" }); };
  new MutationObserver(reveal).observe(el, { childList: true, subtree: true, characterData: true });
  render();
})();
