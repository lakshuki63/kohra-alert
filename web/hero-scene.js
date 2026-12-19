"use strict";
/* Landing hero: a driver goes from a clear road into fog and back, on a loop.
   Clear (scenery at full speed) -> fog rolls in -> lamps on, spoken warning, speed eases to 30 -> fog lifts.
   CSS draws each state; this file only switches classes and eases the scenery speed.
   Paused when off screen or the tab is hidden; one still frame (in fog) with reduced motion. */
(() => {
  const fig = document.querySelector(".hero-scene");
  if (!fig) return;
  const tile = fig.querySelector(".hv-tile");
  const copy = tile.cloneNode(true);
  copy.setAttribute("transform", "translate(560 0)");
  tile.after(copy);

  const speedEl = fig.querySelector(".hv-speed"), stateEl = fig.querySelector(".hv-state"), sign = fig.querySelectorAll(".hv-sign text");
  const t = (k) => (window.Kohra ? Kohra.t(k) : "");
  let fog = false;
  const label = () => {
    stateEl.textContent = t(fog ? "hv_fog" : "hv_clear");
    stateEl.dataset.i18n = fog ? "hv_fog" : "hv_clear"; // so a language switch keeps the right line
  };
  const setFog = (on) => {
    fog = on;
    fig.classList.toggle("is-fog", on);
    sign.forEach((s) => { s.textContent = on ? "30" : "80"; });
    label();
  };

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    setFog(true);
    fig.classList.add("warn", "still");
    speedEl.textContent = "30 km/h";
    return;
  }

  // ease the scenery and wheels between full speed (1) and fog speed (.35)
  const MOVING = new Set(["hv-loop", "hv-lane", "hv-spin", "hv-bob"]);
  let rate = 1, target = 1, kmh = 80, raf = 0;
  const anims = () => fig.getAnimations({ subtree: true }).filter((a) => MOVING.has(a.animationName));
  const tick = () => {
    rate += (target - rate) * 0.06;
    if (Math.abs(target - rate) < 0.005) rate = target;
    anims().forEach((a) => { a.playbackRate = rate; });
    const k = Math.round(30 + (80 - 30) * (rate - 0.35) / 0.65);
    if (k !== kmh) { kmh = k; speedEl.textContent = `${k} km/h`; }
    raf = rate === target ? 0 : requestAnimationFrame(tick);
  };
  const slow = (to) => { target = to; if (!raf) raf = requestAnimationFrame(tick); };

  const steps = [
    [4200, () => { setFog(false); fig.classList.remove("warn"); slow(1); }],
    [1800, () => setFog(true)],                         // fog rolls in
    [4600, () => { fig.classList.add("warn"); slow(0.35); }], // warning spoken, speed eases down
    [1400, () => fig.classList.remove("warn")],         // fog lifts next
  ];
  let i = 0, timer = 0, running = false;
  const next = () => { steps[i][1](); timer = setTimeout(next, steps[i][0]); i = (i + 1) % steps.length; };
  const play = (on) => {
    if (on === running) return;
    running = on;
    fig.classList.toggle("paused", !on);
    if (on) next(); else clearTimeout(timer);
  };
  label();
  let inView = true;
  if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => { inView = e.isIntersecting; play(inView && !document.hidden); }).observe(fig);
  document.addEventListener("visibilitychange", () => play(inView && !document.hidden));
  window.Kohra?.on?.("lang", label);
  // the loop starts with the page's other decoration (theme.js adds html.ready after load)
  const start = () => play(inView && !document.hidden);
  if (document.documentElement.classList.contains("ready")) start();
  else new MutationObserver((_, mo) => { if (document.documentElement.classList.contains("ready")) { mo.disconnect(); start(); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
})();
