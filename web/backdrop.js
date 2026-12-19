/* Page backdrop: a faint texture of airport fog reports (METAR-style lines, the data the
   model learns from), an orange glow where the hero sits, and on mouse/trackpad an orange
   spotlight that follows the pointer. Pure decoration: aria-hidden, no pointer events.
   Also staggers the landing cards in as they scroll into view. */
(() => {
  const STATIONS = ["VIDP", "VIAR", "VILK", "VIAG", "VIJP", "VIBN", "VICG", "VIDN", "VILH", "VIGR"];
  const WX = ["FG", "BR", "HZ", "MIFG", "BCFG", "PRFG", "FG VV001", "BR NSC", "FU"];
  const VIS = ["0050", "0100", "0150", "0200", "0300", "0500", "0800", "1200", "2000"];

  // a small seeded random, so the texture is the same on every visit
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const pad = (n, w) => String(n).padStart(w, "0");

  const W = 560, LH = 26, ROWS = 12, H = LH * ROWS;
  const lines = [];
  for (let i = 0; i < ROWS; i++) {
    const t = pad(Math.floor(rnd() * 31) + 1, 2) + pad(Math.floor(rnd() * 24), 2) + "30Z";
    const temp = Math.floor(rnd() * 12) + 2;
    const parts = [pick(STATIONS), t, pad(Math.floor(rnd() * 36) * 10, 3) + "0" + Math.floor(rnd() * 6) + "KT",
      pick(VIS), pick(WX), pad(temp, 2) + "/" + pad(temp - Math.floor(rnd() * 3), 2), "Q10" + pad(Math.floor(rnd() * 25), 2),
      "p=" + rnd().toFixed(2), pick(VIS) + "M"];
    lines.push(parts.join("  "));
  }
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
    `<g font-family="ui-monospace,Consolas,Menlo,monospace" font-size="12.5" fill="#000">` +
    // each line is stretched to exactly the tile width (ending in a gap), so the repeat has no seam
    lines.map((l, i) => `<text x="0" y="${i * LH + 18}" textLength="${W - 14}" lengthAdjust="spacing" xml:space="preserve">${esc(l)}</text>`).join("") +
    `</g></svg>`;

  const kb = document.createElement("div");
  kb.className = "kb";
  kb.setAttribute("aria-hidden", "true");
  kb.style.setProperty("--kb-tile", `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  kb.style.setProperty("--kb-tw", W + "px");
  kb.style.setProperty("--kb-th", H + "px");
  kb.innerHTML = '<div class="kb-base"></div><div class="kb-amber"></div><div class="kb-spot"><div class="kb-spot-ink"></div></div>';
  document.body.prepend(kb);

  // the spotlight: only with a real pointer, never under reduced motion
  const fine = matchMedia("(hover: hover) and (pointer: fine)");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let x = 0, y = 0, queued = false;
  function paint() {
    queued = false;
    kb.style.setProperty("--kb-x", x + "px");
    kb.style.setProperty("--kb-y", y + "px");
  }
  document.addEventListener("pointermove", (e) => {
    if (!fine.matches || still.matches || e.pointerType !== "mouse") return;
    const r = kb.getBoundingClientRect();
    x = e.clientX - r.left; y = e.clientY - r.top;
    kb.classList.add("on");
    if (!queued) { queued = true; requestAnimationFrame(paint); }
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => kb.classList.remove("on"));

  // landing cards: fade up one after another as they come into view
  if (still.matches || !("IntersectionObserver" in window)) return;
  const groups = [".vis-scale .vs", ".fact-row > div"];
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("in");
      io.unobserve(e.target);
    }
  }, { rootMargin: "0px 0px -8% 0px" });
  for (const sel of groups) {
    document.querySelectorAll(sel).forEach((n, i) => {
      n.classList.add("rv");
      n.style.setProperty("--rv-d", i * 90 + "ms");
      io.observe(n);
    });
  }
})();
