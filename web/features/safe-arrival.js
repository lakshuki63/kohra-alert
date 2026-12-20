/* Safe Arrival: share the ride with family, and a check-in when something seems wrong.
   The check-in logic (createCheckin) is pure so Node can test it (tests/safe_arrival.test.js);
   the rest is the UI, wired to Kohra events. Nothing here ever places a call. */
(() => {
  /* ---------- check-in logic ----------
     motion(g, now)               g = total acceleration in g (gravity included)
     position({speed, km, inFog}, now)   speed km/h or null, km along the route
     tick(now)                    -> "timeout" once, when the countdown runs out
     respond(now)                 -> "cancelled" if it was asking
     Each of motion/position returns "ask" when the check-in should start. */
  function createCheckin(opts = {}) {
    const o = { impactG: 4, stillMs: 10 * 60e3, stillKmh: 3, stillKm: 0.1, timeoutMs: 60e3, quietMs: 2 * 60e3, ...opts };
    let state = "idle", reason = null, deadline = 0, quietUntil = 0, still = null, enabled = !!o.enabled;
    const ask = (why, now) => {
      state = "asking"; reason = why; deadline = now + o.timeoutMs;
      return "ask";
    };
    const api = {
      get state() { return state; },
      get reason() { return reason; },
      get enabled() { return enabled; },
      setEnabled(v) {
        enabled = !!v;
        if (!enabled) { state = "idle"; reason = null; still = null; }
      },
      remainingMs: (now) => (state === "asking" ? Math.max(0, deadline - now) : 0),
      motion(g, now) {
        if (!enabled || state !== "idle" || now < quietUntil || !(g >= o.impactG)) return null;
        return ask("impact", now);
      },
      position({ speed, km, inFog }, now) {
        if (!enabled) return null;
        const slow = speed == null || speed <= o.stillKmh;
        const stayed = still && km != null && still.km != null ? Math.abs(km - still.km) < o.stillKm : !!still;
        if (!inFog || !slow) { still = null; return null; }
        if (!still || !stayed) { still = { since: now, km }; return null; }
        if (state === "idle" && now >= quietUntil && now - still.since >= o.stillMs) {
          still = { since: now, km }; // after this one, wait another full stretch
          return ask("still_fog", now);
        }
        return null;
      },
      tick(now) {
        if (state !== "asking" || now < deadline) return null;
        state = "alerted";
        return "timeout";
      },
      respond(now) {
        if (state !== "asking") return null;
        state = "idle"; reason = null; quietUntil = now + o.quietMs;
        still = still && { since: now, km: still.km };
        return "cancelled";
      },
      reset(now = 0) { state = "idle"; reason = null; quietUntil = now + o.quietMs; },
    };
    return api;
  }
  const YES = /\b(yes|yeah|yep|ok|okay|fine|i'?m ok|haan?|han|ha|theek|thik|ji)\b|हाँ|हां|हा\b|ठीक|जी/i;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createCheckin, YES };
    return;
  }

  /* ---------- browser ---------- */
  const t = Kohra.t, $ = (id) => document.getElementById(id);
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/safe-arrival.css?v=${new URL(document.currentScript.src).searchParams.get("v") || ""}`;
  document.head.appendChild(css);

  const KEY = "kohra-safe-arrival";
  const prefs = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) { return {}; } })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (_) { /* not kept */ } };
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, "");
      else if (v !== false && v != null) n.setAttribute(k, v);
    }
    n.append(...kids.filter((k) => k != null));
    return n;
  };
  const errText = (e) => e?.text || e?.message || String(e);
  const contact = () => prefs.contact || null;
  const profile = () => Kohra.profile?.get?.() || {}; // optional welcome-screen profile (features/profile.js)
  const myName = () => prefs.name || profile().name || "";
  const canCheckin = () => !!(contact()?.confirmed);

  // ---------- plan panel: contact, consent, off switch ----------
  const plan = el("section", { class: "panel sa-panel", id: "sa-plan" });
  $("plan-extras").appendChild(plan);
  let planMsg = "";
  // Collapsed by default (app.js Kohra.fold); the summary line says who gets the link.
  Kohra.fold?.(plan, "safe", () => {
    const c = contact();
    if (c) return t("sa_fold_contact", { hint: c.hint, state: t(c.confirmed ? "sa_confirmed" : "sa_unconfirmed") });
    return profile().family ? t("sa_fold_profile", { email: profile().family }) : t("sa_fold_none");
  });

  async function addContact(email) {
    try {
      const out = await Kohra.api("/safe/contact", { email, name: myName(), lang: Kohra.state.lang });
      prefs.contact = { id: out.contact_id, hint: out.email_hint, confirmed: out.confirmed };
      planMsg = "";
    } catch (e) { planMsg = errText(e); }
    save(); renderPlan();
  }
  async function checkContact() {
    if (!contact()) return;
    try {
      const out = await Kohra.api(`/safe/contact/${contact().id}`);
      prefs.contact.confirmed = out.confirmed;
      if (!out.confirmed) prefs.checkin = false;
    } catch (e) {
      if (/unknown contact/i.test(errText(e))) { prefs.contact = null; prefs.checkin = false; }
      planMsg = errText(e);
    }
    save(); renderPlan();
  }

  function renderPlan() {
    const c = contact();
    const p = profile();
    // From the welcome profile: show it, with Edit, instead of asking again.
    const fromProfile = (label, value) => el("p", { class: "sa-from" },
      el("span", { class: "sa-from-label" }, label), " ", el("b", {}, value), " ",
      el("span", { class: "sa-muted" }, t("sa_from_profile")), " ",
      el("button", { type: "button", class: "link sa-edit", onclick: () => Kohra.profile?.open?.() }, t("sa_edit")));
    const nameIn = p.name && !prefs.name ? fromProfile(t("sa_name"), p.name)
      : el("input", { type: "text", maxlength: "40", value: myName(), "aria-label": t("sa_name"), placeholder: t("sa_name"),
        onchange: (e) => { prefs.name = e.target.value.trim(); save(); } });
    let contactRow;
    if (!c && p.family) {
      contactRow = el("div", { class: "sa-row sa-row-col" }, fromProfile(t("sa_email"), p.family),
        el("button", { type: "button", class: "sa-btn", onclick: () => addContact(p.family) }, t("sa_email_send")));
    } else if (!c) {
      const mail = el("input", { type: "email", maxlength: "254", placeholder: t("sa_email"), "aria-label": t("sa_email"), autocomplete: "email", value: profile().family || "" });
      contactRow = el("form", { class: "sa-row", onsubmit: (e) => { e.preventDefault(); if (mail.value.trim()) addContact(mail.value.trim()); } },
        mail, el("button", { type: "submit", class: "sa-btn" }, t("sa_email_add")));
    } else {
      contactRow = el("div", { class: "sa-row" },
        el("p", { class: c.confirmed ? "sa-ok" : "sa-warn" },
          el("b", { class: c.confirmed ? "sa-badge ok" : "sa-badge warn" }, t(c.confirmed ? "sa_confirmed" : "sa_unconfirmed")), " ",
          t(c.confirmed ? "sa_email_ok" : "sa_email_pending", { hint: c.hint })),
        c.confirmed ? null : el("button", { type: "button", class: "sa-btn", onclick: checkContact }, t("sa_email_check")),
        el("button", { type: "button", class: "sa-btn ghost", onclick: () => { prefs.contact = null; prefs.checkin = false; save(); renderPlan(); } }, t("sa_email_change")));
    }
    const auto = el("label", { class: "sa-check" },
      el("input", { type: "checkbox", checked: !!prefs.autoshare, onchange: (e) => { prefs.autoshare = e.target.checked; save(); } }),
      el("span", {}, t("sa_autoshare")));
    const consent = el("label", { class: "sa-check" },
      el("input", { type: "checkbox", checked: !!prefs.checkin && canCheckin(), disabled: !canCheckin(),
        onchange: (e) => { prefs.checkin = e.target.checked; save(); } }),
      el("span", {}, t("sa_checkin_on")));
    plan.replaceChildren(...[
      el("h2", { class: "panel-title" }, t("sa_title")),
      el("p", { class: "sa-lead" }, t("sa_lead")),
      el("div", { class: "sa-grid" }, nameIn, contactRow),
      c ? null : el("p", { class: "sa-muted" }, t("sa_email_none")),
      c ? null : el("p", { class: "sa-muted" }, t("sa_email_aws")),
      auto,
      el("h3", { class: "sa-h" }, t("sa_consent_h")),
      el("p", { class: "sa-consent" }, t("sa_consent")),
      consent,
      canCheckin() ? null : el("p", { class: "sa-muted" }, t("sa_checkin_needs")),
      el("button", { type: "button", class: "sa-btn ghost", onclick: () => startAsk("impact", true) }, t("sa_test")),
      planMsg ? el("p", { class: "sa-warn", role: "alert" }, planMsg) : null,
    ].filter(Boolean));
  }

  // ---------- ride: sharing ----------
  let ride = null; // { trip, last, fog, timer, checkin, ... }
  const ride$ = el("section", { class: "sa-ride", "aria-live": "polite" });
  $("ride-extras").appendChild(ride$);

  const totalKm = (r) => r?.points?.length ? r.points[r.points.length - 1].km : null;
  const plannedKmh = (r) => {
    const last = r?.points?.[r.points.length - 1];
    return last && last.eta_h > 0 ? last.km / last.eta_h : null;
  };
  function label() {
    const tr = Kohra.state.trip;
    return tr?.from?.label && tr?.to?.label ? `${tr.from.label} → ${tr.to.label}` : "";
  }

  async function share() {
    if (!ride || ride.trip || ride.sharing) return;
    ride.sharing = true; renderRide();
    const r = Kohra.state.result;
    try {
      // Send the contact even if not confirmed here: the server checks, and says why no email went out.
      const out = await Kohra.api("/trip", { contact_id: contact()?.id, label: label(),
        name: myName(), path: r?.path || [], lang: Kohra.state.lang });
      if (!ride) return;
      adopt(out);
    } catch (e) {
      if (ride) ride.error = t("sa_share_fail", { msg: errText(e) });
    }
    if (ride) { ride.sharing = false; renderRide(); }
  }

  /* A trip link made here or by the co-pilot's share_trip: keep its map moving while riding. */
  function adopt(out) {
    ride.trip = out;
    ride.email = out.email || (out.emailed ? "sent" : contact() ? "unconfirmed" : "none");
    ride.hint = contact()?.hint || "";
    if (ride.email === "sent" && contact()) prefs.contact.confirmed = true;
    if (ride.email === "unconfirmed" && contact()) { prefs.contact.confirmed = false; prefs.checkin = false; }
    if (ride.email === "unknown") { prefs.contact = null; prefs.checkin = false; }
    save(); renderPlan();
    postPos();
    ride.timer = setInterval(() => postPos(), 30e3);
  }
  Kohra.on("copilot:share", (out) => { if (ride && !ride.trip && out?.trip_id) { adopt(out); renderRide(); } });

  async function postPos(r0 = ride) {
    const p = r0?.last, tr = r0?.trip;
    if (!p || !tr) return;
    const r = Kohra.state.result, total = totalKm(r), kmh = plannedKmh(r);
    const left = total != null ? Math.max(0, total - p.km) : null;
    const eta = left != null && kmh ? Date.now() / 1000 + (left / kmh) * 3600 : undefined;
    const z = r0.fog;
    try {
      await Kohra.api(`/trip/${tr.trip_id}/pos`, {
        key: tr.key, lat: p.lat, lon: p.lon, speed: p.speed ?? undefined, eta, km_left: left ?? undefined,
        fog: !z?.zone ? "clear" : z.inside ? "inside" : "ahead",
        band: z?.zone ? r?.band_defs?.[z.zone.band]?.key : undefined,
      });
    } catch (e) { console.warn("safe-arrival: position not sent", e); }
  }

  function renderRide() {
    if (!ride) { ride$.replaceChildren(); return; }
    const kids = [];
    if (ride.trip) {
      const url = ride.trip.url;
      kids.push(el("p", { class: "sa-live" }, el("i", { class: "sa-dot" }), t("sa_sharing")));
      kids.push(el("a", { class: "sa-link", href: url, target: "_blank", rel: "noopener" }, url));
      kids.push(el("p", { class: ride.email === "sent" ? "sa-small" : "sa-small sa-bad" }, t(`sa_mail_${ride.email}`, { hint: ride.hint })));
      if (!ride.moving) {
        const wa = `https://wa.me/?text=${encodeURIComponent(t("sa_wa_msg", { label: label() ? ` (${label()})` : "", url }))}`;
        kids.push(el("div", { class: "sa-ride-row" },
          el("a", { class: "ride-btn sa-rbtn sa-wa", href: wa, target: "_blank", rel: "noopener" }, t("sa_whatsapp")),
          navigator.share ? el("button", { type: "button", class: "ride-btn sa-rbtn", onclick: () => navigator.share({ title: t("sa_tr_title"), url }).catch(() => {}) }, t("sa_send")) : null,
          el("button", { type: "button", class: "ride-btn sa-rbtn", onclick: (e) => {
            navigator.clipboard?.writeText(url).then(() => { e.target.textContent = t("sa_copied"); });
          } }, t("sa_copy"))));
      }
    } else if (!ride.moving || ride.sharing) {
      // A tap is only offered while stopped: Ride Mode is hands-free when moving.
      kids.push(el("button", { type: "button", class: "ride-btn sa-rbtn sa-share", disabled: !!ride.sharing, onclick: share }, t("sa_share")));
    }
    if (ride.error) kids.push(el("p", { class: "sa-small sa-bad" }, ride.error));
    if (ride.checkin.enabled) kids.push(el("p", { class: "sa-small" }, t("sa_checkin_active")));
    if (ride.motionDenied) kids.push(el("p", { class: "sa-small" }, t("sa_motion_denied")));
    ride$.replaceChildren(...kids);
  }

  // ---------- check-in ----------
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!ride || !a || a.x == null) return;
    const g = Math.hypot(a.x, a.y, a.z) / 9.81;
    if (ride.checkin.motion(g, Date.now()) === "ask") startAsk("impact");
  }
  function watchMotion() {
    if (typeof DeviceMotionEvent === "undefined") return;
    const go = () => window.addEventListener("devicemotion", onMotion, { passive: true });
    if (typeof DeviceMotionEvent.requestPermission === "function") {
      // iOS: must be asked inside the tap that started the ride (ride:start is emitted in it).
      DeviceMotionEvent.requestPermission().then((s) => {
        if (s === "granted") go();
        else if (ride) { ride.motionDenied = true; renderRide(); }
      }).catch(() => { if (ride) { ride.motionDenied = true; renderRide(); } });
    } else go();
  }

  let ask = null; // { test, reason, timer, rec, overlay, checkin }
  function say(text) {
    Kohra.speech.cancel("checkin"); // replaces its own earlier line, never another feature's warning
    Kohra.speak(text, { priority: "warning", tag: "checkin" });
  }
  function listen() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR || !ask) return;
    try {
      const rec = new SR();
      rec.lang = Kohra.state.lang === "hi" ? "hi-IN" : "en-IN";
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.onresult = (e) => {
        for (const res of e.results) for (const alt of res) if (YES.test(alt.transcript)) return answer();
      };
      rec.onend = () => { if (ask && ask.rec === rec && ask.state === "asking") setTimeout(listen, 300); };
      ask.rec = rec;
      rec.start();
    } catch (_) { /* no mic or not allowed: tapping still works */ }
  }

  function startAsk(reason, test = false) {
    if (ask) return;
    const checkin = test ? createCheckin({ enabled: true, timeoutMs: 20e3 }) : ride?.checkin;
    if (!checkin) return;
    if (test) checkin.motion(99, Date.now());
    ask = { test, sim: !!ride?.sim, reason, checkin, state: "asking", spoke: 0 };
    const count = el("p", { class: "sa-count", role: "timer" });
    const overlay = el("div", { class: "sa-overlay", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "sa-ask-h",
      onclick: (e) => { if (!e.target.closest(".sa-call") && ask?.state === "asking") answer(); } },
      el("div", { class: "sa-ask" },
        el("h2", { id: "sa-ask-h" }, t("sa_ask_title")),
        el("p", { class: "sa-ask-alt" }, t("sa_ask_hi")),
        el("p", { class: "sa-why" }, t(`sa_why_${reason}`)),
        el("p", {}, t("sa_ask_body")),
        count,
        test ? el("p", { class: "sa-small" }, t("sa_ask_test")) : null,
        el("button", { type: "button", class: "sa-okbtn" }, t("sa_ok")),
        el("a", { class: "sa-call", href: "tel:112" }, t("sa_call"))));
    ask.overlay = overlay; ask.count = count;
    document.body.appendChild(overlay);
    overlay.querySelector(".sa-okbtn").focus();
    navigator.vibrate?.([400, 200, 400]);
    say(t("sa_voice"));
    ask.spoke = Date.now();
    setTimeout(listen, 2500); // after the question, so it does not hear itself
    const tick = () => {
      if (!ask) return;
      const now = Date.now();
      count.textContent = t("sa_ask_count", { s: Math.ceil(ask.checkin.remainingMs(now) / 1000) });
      if (now - ask.spoke > 15e3) { say(t("sa_voice")); ask.spoke = now; }
      if (ask.checkin.tick(now) === "timeout") timeout();
    };
    tick();
    ask.timer = setInterval(tick, 250);
  }

  function stopListening() {
    const rec = ask?.rec;
    if (ask) ask.rec = null;
    try { rec?.abort(); } catch (_) { /* already stopped */ }
  }
  function closeAsk() {
    if (!ask) return;
    clearInterval(ask.timer);
    stopListening();
    ask.overlay.remove();
    ask = null;
  }
  function answer() {
    if (!ask || ask.state !== "asking") return;
    ask.checkin.respond(Date.now());
    say(t("sa_voice_ok"));
    closeAsk();
  }
  async function timeout() {
    ask.state = "done";
    clearInterval(ask.timer);
    stopListening();
    Kohra.speech.cancel("checkin");
    const box = ask.overlay.querySelector(".sa-ask"), cur = ask;
    let msg;
    if (cur.test || cur.sim) msg = t("sa_sent_test"); // a demo ride never emails the family
    else {
      const p = ride?.last || lastFix;
      try {
        if (!p) throw new Error("no GPS position yet");
        await Kohra.api("/safe/alert", { contact_id: contact().id, reason: cur.reason, lat: p.lat, lon: p.lon,
          trip_id: ride?.trip?.trip_id, key: ride?.trip?.key, name: myName(), lang: Kohra.state.lang });
        msg = t("sa_sent");
      } catch (e) { msg = t("sa_sent_fail", { msg: errText(e) }); }
    }
    if (ask !== cur) return;
    say(msg);
    box.querySelector(".sa-count").textContent = msg;
    box.querySelector(".sa-okbtn").textContent = t("sa_close");
    box.querySelector(".sa-okbtn").onclick = (e) => { e.stopPropagation(); cur.checkin.reset(Date.now()); closeAsk(); };
  }
  let lastFix = null;

  // ---------- Emergency button (Ride Mode): emails the family contact at once ----------
  const sosBtn = $("ride-sos");
  if (sosBtn) sosBtn.hidden = false;
  const here = () => new Promise((resolve) => {
    const p = ride?.last || lastFix;
    if (p) return resolve(p);
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition((g) => resolve({ lat: g.coords.latitude, lon: g.coords.longitude }),
      () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  });
  async function sos() {
    document.querySelector(".sa-overlay.sa-sos")?.remove();
    const msg = el("p", { class: "sa-sos-msg", role: "status" });
    const overlay = el("div", { class: "sa-overlay sa-sos", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "sa-sos-h" },
      el("div", { class: "sa-ask" },
        el("h2", { id: "sa-sos-h" }, t("sa_sos_title")),
        msg,
        el("a", { class: "sa-call", href: "tel:112" }, t("sa_call")),
        el("button", { type: "button", class: "sa-okbtn", onclick: () => overlay.remove() }, t("sa_close"))));
    document.body.appendChild(overlay);
    navigator.vibrate?.(200);
    // Family email only in the welcome profile: register it now (they get a Confirm email first)
    if (!contact() && profile().family) {
      await addContact(profile().family);
      if (contact()?.confirmed === false) { msg.textContent = t("sa_sos_confirm_sent", { hint: contact().hint }); return; }
    }
    const c = contact();
    if (!c) { msg.textContent = t("sa_sos_none"); return; }
    msg.textContent = t("sa_sos_sending", { hint: c.hint });
    try {
      const p = await here();
      if (!p) throw new Error(t("sa_sos_nogps"));
      await Kohra.api("/safe/alert", { contact_id: c.id, reason: "sos", lat: p.lat, lon: p.lon,
        trip_id: ride?.trip?.trip_id, key: ride?.trip?.key, name: myName(), lang: Kohra.state.lang });
      msg.textContent = t("sa_sos_sent", { hint: c.hint });
    } catch (e) {
      const txt = errText(e);
      if (/unknown contact/i.test(txt)) { prefs.contact = null; save(); renderPlan(); } // expired: add it again
      msg.textContent = /not confirmed/i.test(txt) ? t("sa_sos_unconfirmed", { hint: c.hint })
        : /already alerted/i.test(txt) ? t("sa_sos_recent", { hint: c.hint })
        : /reason must be one of/i.test(txt) ? t("sa_sos_old_server")
        : /unknown contact/i.test(txt) ? t("sa_sos_none")
        : t("sa_sent_fail", { msg: txt });
    }
  }
  if (sosBtn) sosBtn.onclick = sos;
  Kohra.on("lang", () => { if (sosBtn) sosBtn.textContent = t("sa_sos"); });
  if (sosBtn) sosBtn.textContent = t("sa_sos");

  // ---------- events ----------
  Kohra.on("ride:start", ({ sim }) => {
    if (ride) end();
    const enabled = !!prefs.checkin && canCheckin();
    ride = { sim, last: null, fog: null, moving: false, checkin: createCheckin({ enabled }) };
    if (enabled && !sim) watchMotion();
    renderRide();
    if (prefs.autoshare) share();
  });
  Kohra.on("ride:position", (p) => {
    if (!ride) return;
    ride.last = p;
    lastFix = p;
    const moving = p.speed != null && p.speed > 8;
    if (moving !== ride.moving) { ride.moving = moving; renderRide(); }
    const inFog = !!(ride.fog?.zone && ride.fog.inside);
    if (ride.checkin.position({ speed: p.speed, km: p.km, inFog }, Date.now()) === "ask") startAsk("still_fog");
  });
  Kohra.on("ride:fogzone", (z) => { if (ride) { ride.fog = z; } });
  async function end(info = {}) {
    if (!ride) return;
    const r = ride;
    ride = null;
    clearInterval(r.timer);
    window.removeEventListener("devicemotion", onMotion);
    if (ask && !ask.test && ask.state === "asking") closeAsk(); // ending the ride is an answer
    renderRide();
    if (r.trip) {
      await postPos(r);
      Kohra.api(`/trip/${r.trip.trip_id}/end`, { key: r.trip.key, arrived: !!info.arrived }).catch(() => {});
    }
  }
  Kohra.on("ride:end", end);
  Kohra.on("lang", () => { renderPlan(); renderRide(); });
  Kohra.on("profile", () => renderPlan());
  Kohra.on("view", (v) => { if (v === "plan" && contact() && !contact().confirmed) checkContact(); });
  renderPlan();
  if (contact() && !contact().confirmed) checkContact();
})();
