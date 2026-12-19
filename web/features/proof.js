"use strict";
/* Proof card: "Did we get it right last night?" One airport, one day from the stored track record:
   the hours we warned (prediction stored before the day) against the visibility the airport
   reported (METAR). A miss is shown as a miss; a backfilled day says so. Landing page and How. */
(() => {
  const t = Kohra.t;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/proof.css?v=${v}`;
  document.head.appendChild(css);

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const HI_NAMES = {
    VIDP: "दिल्ली", VILK: "लखनऊ", VIAR: "अमृतसर", VICG: "चंडीगढ़", VIJP: "जयपुर", VEPT: "पटना", VEBN: "वाराणसी",
    VIAG: "आगरा", VEGY: "गया", VIGR: "ग्वालियर", VEGK: "गोरखपुर", VIPT: "पंतनगर", VIBY: "बरेली", VEAB: "प्रयागराज",
    VISP: "सरसावा", VIJU: "जम्मू", VIDN: "देहरादून", VEKI: "कुशीनगर", VILD: "लुधियाना",
  };
  let data = null, status = "loading";
  const home = el("section", "band pf pf-home");
  const how = el("section", "doc pf pf-how");
  document.getElementById("home-extras")?.appendChild(home);
  const track = document.getElementById("track");
  if (track) track.after(how);
  else document.getElementById("how-extras")?.appendChild(how);

  const day = (iso) => {
    const d = new Date(`${iso}T12:00:00`);
    return d.toLocaleDateString(Kohra.state.lang === "hi" ? "hi-IN" : "en-IN", { weekday: "short", day: "numeric", month: "short" });
  };

  function strip(hours) {
    const box = el("div", "pf-strip");
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", t("pf_strip_label"));
    const row = (label, cls, on) => {
      const r = el("div", "pf-row");
      r.append(el("span", "pf-lab", label));
      const cells = el("div", "pf-cells");
      for (const h of hours) {
        const c = el("i", `pf-c ${on(h) ? cls : ""} ${h.vis_m == null && cls === "seen" ? "nodata" : ""}`);
        c.title = cls === "said"
          ? t("pf_tip_said", { h: String(h.hour).padStart(2, "0"), p: h.prob == null ? "–" : Math.round(h.prob * 100) })
          : t("pf_tip_seen", { h: String(h.hour).padStart(2, "0"), vis: h.vis_m == null ? "–" : h.vis_m });
        cells.append(c);
      }
      r.append(cells);
      return r;
    };
    box.append(row(t("pf_said"), "said", (h) => h.warned), row(t("pf_seen"), "seen", (h) => h.dense));
    const ticks = el("div", "pf-row pf-ticks");
    ticks.append(el("span", "pf-lab"));
    const tc = el("div", "pf-cells");
    for (let h = 0; h < 24; h++) tc.append(el("span", "mono", h % 6 === 0 ? String(h).padStart(2, "0") : ""));
    ticks.append(tc);
    box.append(ticks);
    return box;
  }

  function fill(root, compact) {
    root.replaceChildren();
    root.hidden = status === "none";
    if (root.hidden) return;
    const head = el("div", "pf-head");
    head.append(el("p", "kicker", t("pf_kicker")));
    // "last night" only when it was last night; an older day is named
    const y = new Date(Date.now() + 5.5 * 3600e3 - 864e5).toISOString().slice(0, 10);
    const title = !data || data.none || data.date === y ? t("pf_h") : t("pf_h_day", { day: day(data.date) });
    head.append(el("h2", compact ? "doc-h" : "section-h", title));
    root.append(head);
    if (status === "loading") { root.append(el("p", "pf-muted", t("pf_loading"))); return; }
    if (status === "error") { root.append(el("p", "pf-muted", t("pf_error")), Kohra.retry(() => { status = "loading"; render(); return load(); })); return; }
    const d = data;
    const card = el("div", `pf-card ${d.verdict}`);
    const meta = el("p", "pf-meta mono");
    const name = Kohra.state.lang === "hi" ? HI_NAMES[d.station] || d.name : d.name;
    meta.append(document.createTextNode(`${day(d.date)} · ${t("pf_airport", { name, code: d.station })}`));
    meta.append(el("span", `pf-src ${d.source}`, t(d.source === "live" ? "pf_live" : "pf_backfill")));
    card.append(meta);
    const caught = d.hits, total = d.hits + d.misses;
    card.append(el("p", "pf-verdict", t(d.verdict === "hit" ? "pf_hit" : caught ? "pf_miss" : "pf_miss0", { n: caught, m: total })));
    if (d.hours) card.append(strip(d.hours));
    const facts = [];
    if (d.warned_hours != null) facts.push(t("pf_said_n", { n: d.warned_hours }));
    facts.push(t("pf_seen_n", { n: d.dense_hours }) + (d.lowest_vis_m != null ? ` ${t("pf_lowest", { m: d.lowest_vis_m })}` : ""));
    facts.push(t("pf_fa", { n: d.false_alarms }));
    card.append(el("p", "pf-facts", facts.join(" ")));
    card.append(el("p", "pf-muted", t(d.source === "live" ? "pf_note_live" : "pf_note_backfill")));
    if (!compact) {
      const a = el("a", "pf-more", t("pf_more"));
      a.href = "#how";
      card.append(a);
    }
    root.append(card);
  }

  function render() { fill(home, false); fill(how, true); }

  async function load() {
    try {
      data = await Kohra.api("/proof");
      status = data.none ? "none" : "ready";
    } catch (e) {
      console.error("proof card failed", e);
      status = "error";
    }
    render();
  }
  Kohra.on("lang", render);
  render();
  load();
})();
