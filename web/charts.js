"use strict";
/* Small SVG charts for the model card and track record. No dependencies.
   Every chart has hover/focus tooltips and a table view. */

const Charts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const W = 560, H = 210, L = 50, R = 12, T = 14, B = 26;

  const el = (tag, attrs = {}, text) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const html = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function frame(root, { title, legend = [], label }) {
    root.replaceChildren();
    root.classList.add("chart");
    root.appendChild(html("h3", "", title));
    if (legend.length > 1) {
      const lg = html("div", "chart-legend");
      for (const item of legend) {
        const s = html("span", "", item.name);
        s.prepend(html("i", `key ${item.cls}`));
        lg.appendChild(s);
      }
      root.appendChild(lg);
    }
    const box = html("div", "chart-box");
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label || title });
    const tip = html("div", "chart-tip");
    tip.hidden = true;
    box.append(svg, tip);
    root.appendChild(box);
    return { svg, tip, box };
  }

  function grid(svg, y, ticks, fmt) {
    for (const v of ticks) {
      svg.appendChild(el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "base" : "grid" }));
      svg.appendChild(el("text", { x: L - 6, y: y(v) + 4, class: "lab end" }, fmt(v)));
    }
  }

  /* Invisible full-height hit area, so thin marks are easy to hover, tap or tab to. */
  function hit({ svg, tip, box }, x, w, text) {
    const r = el("rect", { x, y: 0, width: w, height: H, class: "hit", tabindex: 0, role: "img", "aria-label": text });
    const show = () => {
      tip.textContent = text;
      tip.hidden = false;
      const cx = ((x + w / 2) / W) * box.clientWidth;
      tip.style.left = `${Math.max(0, Math.min(cx - tip.offsetWidth / 2, box.clientWidth - tip.offsetWidth))}px`;
    };
    const hide = () => { tip.hidden = true; };
    r.addEventListener("pointerenter", show);
    r.addEventListener("pointerdown", show);
    r.addEventListener("focus", show);
    r.addEventListener("pointerleave", hide);
    r.addEventListener("blur", hide);
    svg.appendChild(r);
  }

  function table(root, summary, head, rows) {
    const d = html("details", "chart-table");
    d.appendChild(html("summary", "", summary));
    const t = html("table"), tr = html("tr");
    head.forEach((h) => tr.appendChild(html("th", "", h)));
    t.appendChild(tr);
    for (const row of rows) {
      const r = html("tr");
      row.forEach((c) => r.appendChild(html("td", "", c)));
      t.appendChild(r);
    }
    const wrap = html("div", "table-wrap");
    wrap.appendChild(t);
    d.appendChild(wrap);
    root.appendChild(d);
  }

  /* Column with its top corners rounded, sitting on yBottom. */
  const column = (x, yTop, w, yBottom, cls) => {
    const h = Math.max(0, yBottom - yTop), r = Math.min(3, h, w / 2);
    return el("path", { class: cls, d: `M${x},${yBottom}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z` });
  };

  /* items: [{label, value, ref, tip}], value as a column and ref as a tick across it. */
  function columns(root, { title, valueName, refName, items, tableText, head, rows }) {
    const f = frame(root, { title, legend: [{ name: valueName, cls: "s1" }, { name: refName, cls: "s2 line" }] });
    const y = (v) => H - B - v * (H - T - B);
    grid(f.svg, y, [0, 0.25, 0.5, 0.75, 1], (v) => v.toFixed(2));
    const step = (W - L - R) / items.length, bw = Math.min(24, step * 0.62);
    items.forEach((it, i) => {
      const x = L + step * i + (step - bw) / 2;
      f.svg.appendChild(column(x, y(it.value), bw, y(0), "f1"));
      f.svg.appendChild(el("line", { x1: x - 3, x2: x + bw + 3, y1: y(it.ref), y2: y(it.ref), class: "ref" }));
      const last = i === items.length - 1;
      if (i % 5 === 0 || last) f.svg.appendChild(el("text", { x: last ? W - R : x + bw / 2, y: H - 8, class: `lab ${last ? "end" : "mid"}` }, it.label));
    });
    items.forEach((it, i) => hit(f, L + step * i, step, it.tip));
    table(root, tableText, head, rows);
  }

  /* bins: [{p, obs, n}]; the diagonal is perfect calibration. */
  function reliability(root, { title, name, idealName, bins, tip, tableText, head, rows }) {
    const f = frame(root, { title, legend: [{ name, cls: "s1" }, { name: idealName, cls: "ideal line" }] });
    const x = (v) => L + v * (W - L - R), y = (v) => H - B - v * (H - T - B);
    const pct = (v) => `${Math.round(v * 100)}%`;
    grid(f.svg, y, [0, 0.25, 0.5, 0.75, 1], pct);
    for (const v of [0, 0.25, 0.5, 0.75, 1]) f.svg.appendChild(el("text", { x: x(v), y: H - 8, class: `lab ${v === 1 ? "end" : "mid"}` }, pct(v)));
    f.svg.appendChild(el("line", { x1: x(0), y1: y(0), x2: x(1), y2: y(1), class: "diag" }));
    f.svg.appendChild(el("polyline", { points: bins.map((b) => `${x(b.p)},${y(b.obs)}`).join(" "), class: "l1" }));
    bins.forEach((b) => f.svg.appendChild(el("circle", { cx: x(b.p), cy: y(b.obs), r: 5, class: "d1" })));
    const edges = [L, ...bins.slice(1).map((b, i) => (x(b.p) + x(bins[i].p)) / 2), W - R];
    bins.forEach((b, i) => hit(f, edges[i], edges[i + 1] - edges[i], tip(b)));
    table(root, tableText, head, rows);
  }

  /* days: [{label, parts: [a, b, c], tip}], stacked counts. */
  function stacked(root, { title, names, days, tableText, head, rows }) {
    const f = frame(root, { title, legend: names.map((name, i) => ({ name, cls: `s${i + 1}` })) });
    const max = Math.max(4, ...days.map((d) => d.parts.reduce((a, b) => a + b, 0)));
    const unit = Math.ceil(max / 4), top = unit * 4;
    const y = (v) => H - B - (v / top) * (H - T - B);
    grid(f.svg, y, [0, 1, 2, 3, 4].map((k) => k * unit), String);
    const step = (W - L - R) / days.length, bw = Math.min(24, step * 0.7);
    const every = Math.ceil(days.length / 6);
    days.forEach((d, i) => {
      const x = L + step * i + (step - bw) / 2;
      let sum = 0;
      d.parts.forEach((v, k) => {
        if (!v) return;
        const gap = sum ? 2 : 0; // surface gap between stacked segments
        const last = d.parts.slice(k + 1).every((n) => !n);
        const yb = y(sum) - gap, yt = Math.min(yb - 1, y(sum + v));
        f.svg.appendChild(last ? column(x, yt, bw, yb, `f${k + 1}`) : el("rect", { x, y: yt, width: bw, height: yb - yt, class: `f${k + 1}` }));
        sum += v;
      });
      if (i % every === 0) f.svg.appendChild(el("text", { x: x + bw / 2, y: H - 8, class: "lab mid" }, d.label));
    });
    days.forEach((d, i) => hit(f, L + step * i, step, d.tip));
    table(root, tableText, head, rows);
  }

  return { columns, reliability, stacked };
})();
