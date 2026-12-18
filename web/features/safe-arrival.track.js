/* Family view of a shared trip: web/track.html?t=<id>. Polls GET /trip/<id> every 15 s.
   Read-only: it holds no key, so it cannot change the trip. */
(() => {
  const $ = (id) => document.getElementById(id);
  const id = new URLSearchParams(location.search).get("t") || "";
  let lang = "en";
  try { lang = localStorage.getItem("kohra-lang") || (navigator.language.startsWith("hi") ? "hi" : "en"); } catch (_) { /* default */ }
  const t = (k, v = {}) => (Kohra.dict[lang][k] ?? Kohra.dict.en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? "");
  const dur = (s) => {
    s = Math.max(0, Math.round(s));
    if (s < 90) return t("sa_s", { n: s });
    const m = Math.round(s / 60);
    return m < 90 ? t("sa_min", { n: m }) : t("sa_h", { n: Math.floor(m / 60), m: m % 60 });
  };
  let data = null, map = null, line = null, marker = null, fitted = false, failed = 0, timer = null, base = 0, fetchedAt = 0;

  const api = (window.KOHRA_API || "") + "/trip/" + encodeURIComponent(id);
  async function load() {
    try {
      const res = await fetch(api, { cache: "no-store" });
      if (res.status === 404 || res.status === 400) { data = null; failed = -1; }
      else if (!res.ok) throw new Error(res.status);
      else { data = await res.json(); failed = 0; base = data.now; fetchedAt = Date.now(); }
    } catch (_) { failed = Math.max(failed, 0) + 1; }
    if (failed === -1) clearInterval(timer);
    render();
  }
  const nowS = () => base + (Date.now() - fetchedAt) / 1000; // server clock, so a wrong phone clock cannot mislead

  function show(cls, text) {
    const b = $("status");
    b.hidden = !text;
    b.className = "banner " + (cls || "");
    b.textContent = text || "";
  }

  function render() {
    document.documentElement.lang = lang;
    document.title = t("sa_tr_title") + " · Kohra Alert";
    $("title").textContent = t("sa_tr_title");
    $("lang").textContent = lang === "hi" ? "English" : "हिन्दी";
    $("note").textContent = t("sa_tr_note");
    $("call").textContent = t("sa_call");
    if (!data) {
      $("facts").hidden = true;
      $("who").textContent = "";
      show(failed === -1 || !id ? "bad" : "", failed === -1 || !id ? t("sa_tr_expired") : "…");
      return;
    }
    $("who").textContent = data.name ? t("sa_tr_by", { name: data.name }) + (data.label ? ` · ${data.label}` : "") : data.label || "";
    const p = data.pos, now = nowS();
    const facts = [];
    if (p) {
      const age = now - p.at;
      facts.push([t("sa_tr_last"), t("sa_tr_ago", { t: dur(age) }), age > 180 && !data.ended ? "ahead" : ""]);
      if (p.eta) facts.push([t("sa_tr_eta"), new Date(p.eta * 1000).toLocaleTimeString(lang === "hi" ? "hi-IN" : "en-IN", { hour: "2-digit", minute: "2-digit" })]);
      if (p.fog) facts.push([t("sa_tr_fog"), t("sa_tr_fog_" + p.fog), p.fog]);
      if (p.km_left != null) facts.push([t("sa_tr_left"), `${Math.round(p.km_left)} km`]);
      if (p.speed != null) facts.push([t("sa_tr_speed"), `${p.speed} km/h`]);
    }
    const dl = $("facts");
    dl.replaceChildren(...facts.map(([k, v, c]) => {
      const d = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = k; dd.textContent = v; if (c) dd.className = c;
      d.append(dt, dd);
      return d;
    }));
    dl.hidden = !facts.length;

    if (data.ended) show(data.arrived ? "ok" : "", t(data.arrived ? "sa_tr_arrived" : "sa_tr_ended", { t: dur(now - data.ended) }));
    else if (!p) show("", t("sa_tr_waiting"));
    else if (now - p.at > 180) show("warn", t("sa_tr_stale", { t: dur(now - p.at) }));
    else if (failed > 1) show("warn", "…");
    else show("", "");
    draw();
  }

  function draw() {
    if (!window.L || !data) return;
    if (!map) {
      map = L.map("map", { zoomControl: true }).setView([26.5, 78], 6);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap" }).addTo(map);
    }
    if (data.path?.length && !line) line = L.polyline(data.path, { color: "#2a5d8f", weight: 4, opacity: .6 }).addTo(map);
    const p = data.pos;
    if (p) {
      const ll = [p.lat, p.lon];
      if (!marker) marker = L.circleMarker(ll, { radius: 9, color: "#fff", weight: 3, fillColor: "#b3261e", fillOpacity: 1 }).addTo(map);
      else marker.setLatLng(ll);
      if (!fitted) { fitted = true; map.setView(ll, 12); }
      else if (!map.getBounds().pad(-0.15).contains(ll)) map.panTo(ll);
    } else if (line && !fitted) { fitted = true; map.fitBounds(line.getBounds()); }
  }

  $("lang").addEventListener("click", () => {
    lang = lang === "hi" ? "en" : "hi";
    try { localStorage.setItem("kohra-lang", lang); } catch (_) { /* not kept */ }
    render();
  });
  render();
  if (id) { load(); timer = setInterval(load, 15e3); setInterval(() => data && render(), 5e3); }
})();
