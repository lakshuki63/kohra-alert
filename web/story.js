"use strict";
/* Landing page story: the step nearest the middle of the screen sets data-scene on the map,
   and CSS animates the change. Sections fade in once as they scroll into view.
   Without IntersectionObserver (or with reduced motion) everything simply stays visible. */
(() => {
  const stage = document.querySelector(".story-stage");
  const steps = [...document.querySelectorAll(".story-step")];
  if (!stage || !steps.length || !("IntersectionObserver" in window)) return;
  document.documentElement.classList.add("story-on");

  const show = (s) => {
    stage.dataset.scene = s;
    steps.forEach((li) => li.classList.toggle("on", li.dataset.s === s));
  };
  show("1");
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) show(e.target.dataset.s);
  }, { rootMargin: "-48% 0px -42% 0px" });
  steps.forEach((li) => io.observe(li));

  // fade-in for the bands below, once each
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
  }, { rootMargin: "0px 0px -12% 0px" });
  document.querySelectorAll("#view-home .band, .story-head").forEach((n) => { n.classList.add("rise"); seen.observe(n); });
})();

// Facts band: the big numbers count up once when they scroll into view.
(() => {
  const nums = [...document.querySelectorAll(".fact-row dt")];
  if (!nums.length || !("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const end = +e.target.textContent, t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / 900);
        e.target.textContent = String(Math.round(end * (1 - (1 - k) ** 3)));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }, { rootMargin: "0px 0px -15% 0px" });
  nums.forEach((n) => io.observe(n));
})();
