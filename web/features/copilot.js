"use strict";
/* Kohra Co-pilot: Ask Kohra that can act. The API (Bedrock tool use) may re-plan the departure,
   find where to wait out fog, share the trip or set an alert; this file does the UI side of each
   (actions in the /ask answer). Plan tab: a panel under the result. Ride Mode: ask-kohra.js sends
   the same trip and calls Kohra.copilot.act(), still voice-only while moving. */
(() => {
  const t = Kohra.t;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/copilot.css?v=${v}`;
  document.head.appendChild(css);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  /* The trip the page shows, for the tools. Only a routed trip (From/To) can be re-planned. */
  function trip() {
    const tr = Kohra.state.trip, r = Kohra.state.result;
    if (!tr?.from || !tr?.to || !r?.routed) return null;
    const short = (s) => (typeof shortName === "function" ? shortName(s) : s);
    const out = {
      origin: [tr.from.lat, tr.from.lon], destination: [tr.to.lat, tr.to.lon], vehicle: r.vehicle,
      label: `${short(tr.from.label)} → ${short(tr.to.label)}`,
      depart: r.departures?.[Kohra.state.selected]?.time,
    };
    if (r.route_alt) out.route = r.route_alt; // an alternative road picked in the route cards
    try { out.contact_id = JSON.parse(localStorage.getItem("kohra-safe-arrival"))?.contact?.id || undefined; } catch (_) { /* none */ }
    const email = document.getElementById("email");
    if (email && email.value.trim() && email.checkValidity()) out.email = email.value.trim();
    return out;
  }

  // ---------- plan tab panel ----------
  const panel = el("section", "panel cp");
  panel.hidden = true;
  const anchor = document.getElementById("result");
  if (anchor) anchor.after(panel);
  else document.getElementById("plan-extras")?.appendChild(panel);
  panel.innerHTML = `
    <h2 class="panel-title cp-title"></h2>
    <p class="hint cp-sub"></p>
    <div class="chips cp-chips"></div>
    <form class="cp-form">
      <input class="cp-text" type="text" maxlength="300" autocomplete="off" enterkeyhint="send">
      <button type="button" class="btn secondary cp-mic"></button>
      <button type="submit" class="btn primary cp-send"></button>
    </form>
    <p class="cp-status hint" role="status"></p>
    <div class="cp-answer" aria-live="polite"></div>
    <div class="cp-out"></div>`;
  const $ = (s) => panel.querySelector(s);
  const input = $(".cp-text"), status = $(".cp-status"), answerEl = $(".cp-answer"), outEl = $(".cp-out"), mic = $(".cp-mic");
  const CHIPS = ["cp_q_later", "cp_q_stop", "cp_q_share", "cp_q_alert"];
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let busy = false, rec = null, share = null, alertAt = null, alertConfirmed = false, lastAnswer = null;

  function render() {
    panel.hidden = !Kohra.state.result;
    $(".cp-title").textContent = t("cp_title");
    $(".cp-sub").textContent = trip() ? t("cp_sub") : t("cp_sub_preset");
    input.placeholder = t("cp_placeholder");
    $(".cp-send").textContent = busy ? t("cp_busy") : t("cp_send");
    $(".cp-send").disabled = busy;
    mic.textContent = rec ? t("cp_listening") : t("cp_mic");
    mic.hidden = !Recognition;
    $(".cp-chips").replaceChildren(...CHIPS.map((k) => {
      const b = el("button", "chip", t(k));
      b.type = "button";
      b.disabled = busy;
      b.onclick = () => ask(t(k));
      return b;
    }));
    renderAnswer();
    renderOut();
  }

  function renderAnswer() {
    answerEl.replaceChildren();
    if (!lastAnswer) return;
    answerEl.append(el("p", "cp-a", lastAnswer.answer));
    const src = lastAnswer.worded_by === "rules" ? t("cp_source_tools") : lastAnswer.source === "rules" ? t("cp_source_rules") : t("cp_source_ai");
    const did = (lastAnswer.tools || []).map((n) => t(`cp_tool_${n}`)).join(" · ");
    answerEl.append(el("p", "cp-src", did ? `${src} · ${did}` : src));
  }

  function renderOut() {
    outEl.replaceChildren();
    if (share) {
      const box = el("div", "cp-share");
      box.append(el("b", null, t("cp_share_h")));
      const a = el("a", "cp-link mono", share.url);
      a.href = share.url;
      a.target = "_blank";
      a.rel = "noopener";
      const copy = el("button", "btn secondary", t("cp_copy"));
      copy.type = "button";
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(share.url); copy.textContent = t("cp_copied"); } catch (_) { copy.textContent = t("cp_copy_fail"); }
      };
      const wa = el("a", "btn secondary", "WhatsApp");
      wa.href = `https://wa.me/?text=${encodeURIComponent(t("cp_wa", { url: share.url }))}`;
      wa.target = "_blank";
      wa.rel = "noopener";
      const row = el("div", "cp-row");
      row.append(copy, wa);
      box.append(a, row, el("p", "hint", t(`cp_email_${share.email || "none"}`)));
      outEl.append(box);
    }
    if (alertAt) outEl.append(el("p", "cp-alert", t(alertConfirmed ? "cp_alert_added" : "cp_alert_set", { time: alertAt })));
  }

  /* Do the UI side of what the co-pilot did. In Ride Mode only what is safe without looking. */
  function act(actions = []) {
    for (const a of actions) {
      Kohra.emit("copilot:action", a); // places, emergency, routes: drawn by copilot-here / safest-route
      if (a.type === "replan" && !Kohra.state.riding) Kohra.replan(a.depart_at);
      if (a.type === "stops") {
        Kohra.emit("pullover:plan", a.plan);
        if (!Kohra.state.riding) document.querySelector(".po")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      if (a.type === "share") { share = a.trip; Kohra.emit("copilot:share", a.trip); }
      if (a.type === "alert") {
        alertAt = a.time;
        alertConfirmed = !!a.confirmed;
        const dt = document.getElementById("depart-time");
        if (dt) dt.value = a.time;
      }
    }
    renderOut();
  }

  function context() {
    const r = Kohra.state.result;
    if (!r) return null;
    const hi = Kohra.state.lang === "hi";
    const ctx = { advice: hi ? r.advice_hi : r.advice, distance_km: r.distance_km, vehicle: r.vehicle };
    if (r.best) Object.assign(ctx, { best_time: r.best.time, best_risk: r.best.risk });
    const tr = trip();
    if (tr) ctx.trip = tr;
    return ctx;
  }

  async function ask(text, byVoice = false) {
    text = (text || "").trim().slice(0, 300);
    if (!text || busy) return;
    busy = true;
    status.textContent = t("cp_thinking");
    render();
    try {
      const body = { text, lang: Kohra.state.lang };
      const ctx = context();
      if (ctx) body.context = ctx;
      const out = await Kohra.api("/ask", body);
      lastAnswer = out;
      input.value = "";
      status.textContent = "";
      act(out.actions);
      if (byVoice) Kohra.speak(out.answer, { priority: "answer", lang: Kohra.state.lang, tag: "copilot" });
    } catch (e) {
      status.textContent = e?.text || t("cp_error");
    } finally {
      busy = false;
      render();
    }
  }

  $(".cp-form").addEventListener("submit", (ev) => { ev.preventDefault(); ask(input.value); });
  mic.addEventListener("click", () => {
    if (rec) { rec.stop(); return; }
    rec = new Recognition();
    rec.lang = Kohra.state.lang === "hi" ? "hi-IN" : "en-IN";
    rec.interimResults = false;
    let heard = "";
    rec.onresult = (ev) => { heard = ev.results[0]?.[0]?.transcript || ""; };
    rec.onerror = (ev) => { status.textContent = ev.error === "not-allowed" ? t("cp_mic_denied") : t("cp_heard_nothing"); };
    rec.onend = () => { rec = null; render(); if (heard) { input.value = heard; ask(heard, true); } };
    rec.start();
    render();
  });

  // A new trip (not a re-plan of this one) clears the last answer and link.
  let tripKey = "";
  Kohra.on("forecast", () => {
    const tr = trip(), k = tr ? `${tr.origin}|${tr.destination}|${tr.vehicle}` : "";
    if (k !== tripKey) { tripKey = k; share = null; alertAt = null; lastAnswer = null; }
    render();
  });
  Kohra.on("lang", render);
  Kohra.copilot = { trip, act };
  render();
})();
