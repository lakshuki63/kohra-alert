/* Profile: a welcome screen for first-time visitors and a header chip. Not a login: no password,
   nothing leaves the phone. "Keep me signed in on this phone" on = localStorage, off = this tab only
   (sessionStorage). The profile pre-fills Plan a trip's vehicle, the language and Safe Arrival
   (Kohra.profile.get(), "profile" event). index.html adds class pf-first before paint so the
   landing page does not flash under the welcome screen. */
(() => {
  const t = Kohra.t;
  const KEY = "kohra-profile", SEEN = "kohra-welcome";
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/profile.css?v=${new URL(document.currentScript.src).searchParams.get("v") || ""}`;
  document.head.appendChild(css);

  const read = (store) => { try { return JSON.parse(store.getItem(KEY)); } catch (_) { return null; } };
  const store = (s, k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch (_) { /* storage blocked */ } };
  let profile = read(localStorage) || read(sessionStorage);
  let kept = !!read(localStorage);
  const seen = () => { try { return !!(localStorage.getItem(SEEN) || sessionStorage.getItem(SEEN)); } catch (_) { return true; } };

  function save(p, keep) {
    profile = p;
    kept = keep;
    store(localStorage, KEY, keep ? JSON.stringify(p) : null);
    store(sessionStorage, KEY, keep ? null : JSON.stringify(p));
    store(keep ? localStorage : sessionStorage, SEEN, "1");
    apply();
    renderChip();
    Kohra.emit("profile", p);
  }

  /* Pre-fill: language, Plan a trip vehicle. Safe Arrival reads Kohra.profile.get() itself. */
  function apply() {
    if (!profile) return;
    if (profile.lang && profile.lang !== Kohra.state.lang) document.getElementById("lang")?.click();
    const radio = profile.vehicle && document.querySelector(`input[name=vehicle][value=${profile.vehicle}]`);
    if (radio && !radio.checked) { radio.checked = true; radio.dispatchEvent(new Event("change")); }
  }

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
  const ico = (id) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("class", "ico");
    s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
    u.setAttribute("href", `#i-${id}`);
    s.appendChild(u);
    return s;
  };

  // ---------- welcome / edit screen ----------
  let screen = null;
  function open(editing) {
    screen?.remove();
    const p = profile || {};
    const draft = {
      name: p.name || "", vehicle: p.vehicle || document.querySelector("input[name=vehicle]:checked")?.value || "car",
      family: p.family || "", lang: Kohra.state.lang, keep: profile ? kept : true,
    };
    let error = "";
    screen = el("div", { class: "pf-screen", role: "dialog", "aria-modal": "true", "aria-labelledby": "pf-h" });
    const render = () => {
      const langBtn = (code, label) => el("button", { type: "button", class: "pf-seg-btn", "aria-pressed": String(draft.lang === code), lang: code,
        onclick: () => { draft.lang = code; if (Kohra.state.lang !== code) document.getElementById("lang")?.click(); render(); } }, label);
      const veh = (v) => el("label", { class: "pf-veh" },
        el("input", { type: "radio", name: "pf-vehicle", value: v, checked: draft.vehicle === v, onchange: () => { draft.vehicle = v; } }),
        el("span", {}, ico(v), el("b", {}, t(`v_${v}`))));
      const name = el("input", { type: "text", id: "pf-name", maxlength: "40", autocomplete: "given-name", value: draft.name, placeholder: t("pf_name_ph"),
        oninput: (e) => { draft.name = e.target.value; } });
      const family = el("input", { type: "email", id: "pf-family", maxlength: "254", autocomplete: "off", inputmode: "email", value: draft.family,
        placeholder: t("pf_family_ph"), "aria-describedby": "pf-family-hint", oninput: (e) => { draft.family = e.target.value; } });
      const keep = el("input", { type: "checkbox", id: "pf-keep", checked: draft.keep, onchange: (e) => { draft.keep = e.target.checked; render(); } });
      const submit = (ev) => {
        ev.preventDefault();
        const fam = draft.family.trim();
        if (fam && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fam)) { error = t("pf_bad_email"); render(); return; }
        save({ name: draft.name.trim().slice(0, 40), vehicle: draft.vehicle, family: fam, lang: draft.lang }, draft.keep);
        close();
      };
      const skip = () => {
        if (editing) { close(); return; }
        store(localStorage, SEEN, "1");
        close();
      };
      screen.replaceChildren(el("form", { class: "pf-card", onsubmit: submit, novalidate: true },
        el("p", { class: "kicker pf-kicker" }, t("pf_kicker")),
        el("h1", { class: "pf-h", id: "pf-h" }, t(editing ? "pf_edit_h" : "pf_h")),
        editing ? null : el("p", { class: "pf-p" }, t("pf_p")),
        el("div", { class: "pf-field" }, el("span", { class: "pf-label" }, t("pf_lang")),
          el("div", { class: "pf-seg", role: "group", "aria-label": t("pf_lang") }, langBtn("en", "English"), langBtn("hi", "हिंदी"))),
        el("label", { class: "pf-field", for: "pf-name" }, el("span", { class: "pf-label" }, t("pf_name")), name),
        el("fieldset", { class: "pf-field pf-vehs" }, el("legend", { class: "pf-label" }, t("pf_vehicle")), veh("bike"), veh("car"), veh("truck")),
        el("label", { class: "pf-field", for: "pf-family" }, el("span", { class: "pf-label" }, t("pf_family")), family,
          el("small", { class: "pf-hint", id: "pf-family-hint" }, t("pf_family_hint"))),
        el("label", { class: "pf-keep" }, keep, el("span", {}, t("pf_keep"))),
        error ? el("p", { class: "pf-error", role: "alert" }, error) : null,
        el("button", { type: "submit", class: "btn primary block pf-go" }, t(editing ? "pf_save" : "pf_start")),
        el("button", { type: "button", class: "btn quiet block pf-skip", onclick: skip }, t(editing ? "pf_cancel" : "pf_skip")),
        el("p", { class: "pf-note" }, t(draft.keep ? "pf_note" : "pf_note_tab")),
      ));
    };
    render();
    document.body.appendChild(screen);
    document.documentElement.classList.add("pf-open");
    screen.querySelector(".pf-go")?.focus({ preventScroll: true });
    screen._render = render;
  }
  function close() {
    if (screen) screen.remove();
    screen = null;
    document.documentElement.classList.remove("pf-first", "pf-open");
    window.scrollTo(0, 0);
  }

  // ---------- header chip ----------
  function personIcon() {
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "pf-person");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4 0-7 2-7 4.5V20h14v-1.5C19 16 16 14 12 14Z");
    path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
    return svg;
  }
  const chip = el("div", { class: "pf-chip-wrap" });
  let menuOpen = false, sure = false;
  function renderChip() {
    const label = profile?.name ? profile.name.split(/\s+/)[0] : t("pf_chip");
    // The name's initial, or a person icon when there is no name.
    const initial = (profile?.name || "").trim().charAt(0).toUpperCase();
    const avatar = el("i", { class: "pf-avatar", "aria-hidden": "true" }, initial || personIcon());
    const btn = el("button", { type: "button", class: "pf-chip", "aria-haspopup": "true", "aria-expanded": String(menuOpen), "aria-label": label,
      onclick: (e) => { e.stopPropagation(); menuOpen = !menuOpen; sure = false; renderChip(); } },
      avatar, el("span", { class: "pf-chip-name" }, label));
    const menu = menuOpen ? el("div", { class: "pf-menu", role: "menu" },
      el("button", { type: "button", role: "menuitem", onclick: () => { menuOpen = false; renderChip(); open(true); } }, t("pf_edit")),
      el("button", { type: "button", role: "menuitem", class: sure ? "pf-danger sure" : "pf-danger", onclick: (e) => {
        e.stopPropagation();
        if (!sure) { sure = true; renderChip(); return; }
        clearAll();
      } }, t(sure ? "pf_clear_sure" : "pf_clear")),
      el("p", { class: "pf-menu-note" }, t(kept || !profile ? "pf_note" : "pf_note_tab")),
      el("p", { class: "pf-menu-note" }, t("pf_clear_note"))) : null;
    chip.replaceChildren(btn, menu || "");
  }
  document.addEventListener("click", (e) => { if (menuOpen && !chip.contains(e.target)) { menuOpen = false; renderChip(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menuOpen) { menuOpen = false; renderChip(); } });

  function clearAll() {
    for (const s of [localStorage, sessionStorage]) {
      try { Object.keys(s).filter((k) => k.startsWith("kohra")).forEach((k) => s.removeItem(k)); } catch (_) { /* blocked */ }
    }
    location.hash = "";
    location.reload();
  }

  document.getElementById("lang")?.after(chip);
  Kohra.profile = { get: () => (profile ? { ...profile } : null), open: () => open(!!profile), clear: clearAll };
  Kohra.on("lang", () => {
    renderChip();
    screen?._render?.();
    if (profile && profile.lang !== Kohra.state.lang) { profile.lang = Kohra.state.lang; save(profile, kept); } // the header toggle updates the profile
  });
  renderChip();
  apply();
  if (!seen() && !Kohra.state.riding && !/track\.html/.test(location.pathname)) open(false);
  else document.documentElement.classList.remove("pf-first");
})();
