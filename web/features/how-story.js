"use strict";
/* How it works, the friendly top: four steps, the architecture diagram (theme-aware image), and the
   results in plain numbers (dot grids, bars, 16-winter backtest, rule of thumb, live track record,
   four fog levels). All numbers come from /model and /track-record; nothing is hard-coded. */
(() => {
  const t = Kohra.t;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/how-story.css?v=${v}`;
  document.head.appendChild(css);

  const view = document.getElementById("view-how");
  const head = view?.querySelector(".how-head");
  if (!view || !head) return;
  const root = document.createElement("div");
  root.className = "hs";
  head.after(root);

  const h = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const pct = (x) => Math.round(x * 100);
  const theme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
  let model = null, track = null, trackFailed = false;

  function dots(filled, label) {
    const g = h("div", "hs-dots");
    g.setAttribute("role", "img");
    g.setAttribute("aria-label", label);
    for (let i = 0; i < 100; i++) g.appendChild(h("i", i < filled ? "on" : ""));
    return g;
  }
  function bar(label, value, max, cls) {
    const row = h("div", "hs-bar " + (cls || ""));
    row.appendChild(h("span", "hs-bar-l", label));
    const track = h("span", "hs-bar-t");
    const fill = h("b");
    fill.style.setProperty("--w", Math.max(1.5, (value / max) * 100) + "%");
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(h("span", "hs-bar-v", max === 100 ? Math.round(value) + "%" : value.toFixed(2)));
    return row;
  }
  function card(title, body, ...kids) {
    const c = h("article", "hs-card");
    c.appendChild(h("h3", null, title));
    kids.forEach((k) => k && c.appendChild(k));
    if (body) c.appendChild(h("p", "hs-note", body));
    return c;
  }

  function render() {
    root.replaceChildren();
    // 1. four steps
    const intro = h("section", "doc hs-intro");
    intro.appendChild(h("p", "kicker", t("hs_kicker")));
    intro.appendChild(h("h2", "hs-h", t("hs_h")));
    const steps = h("ol", "hs-steps");
    for (const i of [1, 2, 3, 4]) {
      const li = h("li");
      li.appendChild(h("span", "hs-num", String(i).padStart(2, "0")));
      li.appendChild(h("h3", null, t(`hs_s${i}_h`)));
      li.appendChild(h("p", null, t(`hs_s${i}_p`)));
      steps.appendChild(li);
    }
    intro.appendChild(steps);
    root.appendChild(intro);

    // 2. architecture
    const arch = h("section", "doc hs-arch");
    arch.appendChild(h("h2", "hs-h", t("hs_arch_h")));
    arch.appendChild(h("p", "hs-lede", t("hs_arch_p")));
    const src = `img/arch-${theme()}.svg?v=${v}`;
    const fig = h("figure", "hs-fig");
    const a = h("a");
    a.href = src;
    a.target = "_blank";
    a.rel = "noopener";
    const img = h("img");
    img.src = src;
    img.alt = "Kohra Alert architecture: phone app on AWS Amplify, API Gateway, Lambda with the XGBoost fog model, Amazon Location, DynamoDB, Bedrock, Polly, EventBridge, SNS and CloudWatch; Open-Meteo weather and METAR airport visibility from outside AWS; offline training of four XGBoost models.";
    img.width = 1200;
    img.height = 760;
    img.loading = "lazy";
    a.appendChild(img);
    fig.appendChild(a);
    const cap = h("figcaption");
    const open = h("a", "link", t("hs_arch_open"));
    open.href = src;
    open.target = "_blank";
    open.rel = "noopener";
    cap.appendChild(open);
    fig.appendChild(cap);
    arch.appendChild(fig);
    root.appendChild(arch);

    // 3. results
    const res = h("section", "doc hs-res");
    res.appendChild(h("p", "kicker", t("hs_res_kicker")));
    res.appendChild(h("h2", "hs-h", t("hs_res_h")));
    res.appendChild(h("p", "hs-lede", t("hs_res_p")));
    const grid = h("div", "hs-grid");
    const m = model?.metrics;
    if (m?.dense) {
      const d = m.dense;
      const r = pct(d.recall), p = pct(d.precision);
      grid.appendChild(card(t("hs_c1_h", { n: r }), t("hs_c1_p"), dots(r, `${r} of 100`)));
      grid.appendChild(card(t("hs_c2_h", { n: p }), t("hs_c2_p"), dots(p, `${p} of 100`)));
      const x = (Math.round((d.pr_auc / d.base_rate) * 10) / 10).toFixed(1);
      const bars = h("div", "hs-bars");
      bars.appendChild(bar(t("hs_c3_model"), d.pr_auc, 1, "hs-me"));
      bars.appendChild(bar(t("hs_c3_chance"), d.base_rate, 1, "hs-chance"));
      grid.appendChild(card(t("hs_c3_h", { x }), t("hs_c3_p"), bars));
      const winters = model.backtest?.winters || [];
      if (winters.length) {
        const beat = winters.filter((w) => w.dense && w.dense.pr_auc > w.dense.base_rate).length;
        const max = Math.max(...winters.map((w) => w.dense?.pr_auc || 0), 0.5);
        const chart = h("div", "hs-winters");
        chart.setAttribute("role", "img");
        chart.setAttribute("aria-label", `${beat} of ${winters.length}`);
        for (const w of winters) {
          const col = h("span", "hs-w");
          col.title = `${w.label}: PR-AUC ${w.dense.pr_auc.toFixed(2)} · chance ${w.dense.base_rate.toFixed(2)}`;
          const b = h("b");
          b.style.setProperty("--h", (w.dense.pr_auc / max) * 100 + "%");
          const c = h("i");
          c.style.setProperty("--h", (w.dense.base_rate / max) * 100 + "%");
          col.append(b, c);
          chart.appendChild(col);
        }
        const axis = h("div", "hs-axis");
        axis.append(h("span", null, winters[0].label), h("span", null, winters[winters.length - 1].label));
        const wrap = h("div");
        wrap.append(chart, axis);
        grid.appendChild(card(t("hs_c4_h", { n: beat }), t("hs_c4_p"), wrap));
      }
      if (d.baseline_rule) {
        const cmp = h("div", "hs-cmp");
        for (const [k, me, rule] of [["hs_c5_caught", d.recall, d.baseline_rule.recall], ["hs_c5_right", d.precision, d.baseline_rule.precision]]) {
          const g = h("div", "hs-cmp-g");
          g.appendChild(h("p", "hs-cmp-h", t(k)));
          g.appendChild(bar(t("hs_c3_model"), me * 100, 100, "hs-me hs-pc"));
          g.appendChild(bar(t("hs_c5_rule"), rule * 100, 100, "hs-rule hs-pc"));
          cmp.appendChild(g);
        }
        grid.appendChild(card(t("hs_c5_h"), t("hs_c5_p"), cmp));
      }
      if (track && track.recall != null) {
        const days = (track.live_days || 0) + (track.backfill_days || 0);
        const big = h("div", "hs-live");
        big.append(h("b", null, pct(track.recall) + "%"), h("span", null, t("hs_c5_caught")), h("b", null, pct(track.precision) + "%"), h("span", null, t("hs_c5_right")));
        grid.appendChild(card(t("hs_c6_h", { r: pct(track.recall), p: pct(track.precision) }), t("hs_c6_p", { d: days, b: track.backfill_days || 0 }), big));
      } else if (!trackFailed) {
        grid.appendChild(card("…", t("hs_c6_wait")));
      }
    }
    res.appendChild(grid);

    // 4. four levels
    if (m?.dense) {
      const lv = h("div", "hs-levels");
      lv.appendChild(h("h3", null, t("hs_lv_h")));
      lv.appendChild(h("p", "hs-note", t("hs_lv_p")));
      for (const [key, lab] of [["very_dense", "hs_lv_vd"], ["dense", "hs_lv_dn"], ["moderate", "hs_lv_md"], ["fog", "hs_lv_fg"]]) {
        const s = m[key];
        if (!s) continue;
        const row = h("div", "hs-lv");
        row.appendChild(h("span", "hs-lv-l", t(lab)));
        const tr = h("span", "hs-lv-t");
        const b = h("b");
        b.style.setProperty("--w", s.pr_auc * 100 + "%");
        const c = h("i");
        c.style.setProperty("--x", s.base_rate * 100 + "%");
        tr.append(b, c);
        row.appendChild(tr);
        row.appendChild(h("span", "hs-lv-v", `${s.pr_auc.toFixed(2)} · ${t("hs_better", { x: Math.round(s.pr_auc / s.base_rate) })}`));
        lv.appendChild(row);
      }
      res.appendChild(lv);
    }

    // 5. trust + glossary
    const trust = h("div", "hs-trust");
    trust.appendChild(h("h3", null, t("hs_trust_h")));
    const ul = h("ul");
    for (const i of [1, 2, 3, 4, 5]) ul.appendChild(h("li", null, t(`hs_t${i}`)));
    trust.appendChild(ul);
    res.appendChild(trust);
    const gl = h("details", "hs-gl");
    gl.appendChild(h("summary", null, t("hs_gl_h")));
    const dl = h("ul");
    for (const k of ["recall", "prec", "prauc", "cal", "bt"]) dl.appendChild(h("li", null, t(`hs_gl_${k}`)));
    gl.appendChild(dl);
    res.appendChild(gl);
    res.appendChild(h("p", "hs-more", t("hs_more")));
    root.appendChild(res);
  }

  Kohra.on("lang", render);
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  render();
  Kohra.api("/model").then((d) => { model = d; render(); }).catch(() => {});
  Kohra.api("/track-record?days=30").then((d) => { track = d; render(); }).catch(() => { trackFailed = true; render(); });
})();
