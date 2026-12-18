/* Ask Kohra: ask about fog and speed on this ride, by voice or text, and hear the answer.
   Lives in #ride-extras. Safety: it only takes a question while the vehicle is stopped
   (speed under 5 km/h); while moving it says "I'll answer when you stop." */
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
  let audio = null;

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
    mic.textContent = rec ? t("ak_listening") : t("ak_mic");
    mic.hidden = !Recognition;
    input.placeholder = t("ak_placeholder");
    sendBtn.textContent = t("ak_send");
    const off = moving() || busy;
    mic.disabled = input.disabled = sendBtn.disabled = off;
    if (moving()) status.textContent = t("ak_moving");
    else if (status.textContent === t("ak_moving")) status.textContent = "";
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
    return ctx;
  }

  function speakLocal(text) {
    const s = window.speechSynthesis;
    if (!s) return;
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = langCode();
    const v = s.getVoices().find((x) => x.lang === u.lang) || s.getVoices().find((x) => x.lang.startsWith(u.lang.slice(0, 2)));
    if (v) u.voice = v;
    s.speak(u);
  }

  async function say(text) {
    try {
      audio?.pause();
      const out = await Kohra.api("/speak", { text, lang: Kohra.state.lang });
      audio = new Audio(`data:${out.content_type};base64,${out.audio}`);
      await audio.play();
    } catch (e) {
      speakLocal(text); // no Polly, no network, or autoplay blocked: the browser's voice
    }
  }

  async function ask(text) {
    text = (text || "").trim().slice(0, 300);
    if (!text) return;
    if (moving()) {
      status.textContent = t("ak_moving");
      say(t("ak_moving"));
      return;
    }
    busy = true;
    render();
    status.textContent = t("ak_thinking");
    try {
      const body = { text, lang: Kohra.state.lang };
      const ctx = context();
      if (ctx) body.context = ctx;
      const out = await Kohra.api("/ask", body);
      answerEl.textContent = out.answer;
      sourceEl.textContent = t(out.source === "bedrock" ? "ak_source_bedrock" : "ak_source_rules");
      status.textContent = "";
      input.value = "";
      say(out.answer);
    } catch (e) {
      status.textContent = e?.text || t("ak_error");
    } finally {
      busy = false;
      render();
    }
  }

  mic.addEventListener("click", () => {
    if (rec) { rec.stop(); return; }
    if (moving()) { status.textContent = t("ak_moving"); say(t("ak_moving")); return; }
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
      if (heard) { input.value = heard; ask(heard); }
    };
    status.textContent = "";
    rec.start();
    render();
  });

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
      if (moving() && rec) rec.abort();
      render();
    }
  });
  Kohra.on("ride:fogzone", (z) => {
    ride.zone = z.zone;
    ride.inside = !!z.inside;
  });
  Kohra.on("ride:end", () => {
    rec?.abort();
    audio?.pause();
  });
  Kohra.on("lang", render);
  render();
})();
