"use strict";
/* Hands-free Ask Kohra in Ride Mode (feature ask-hands-free).
   - Tap anywhere on the lower half of the ride screen (not on a button or the map) to talk:
     a full-width listening bar shows it is on; tap again to stop.
   - While stopped: question chips (fog, petrol pump, temperature, can I stop here, safest place
     to wait) and the answer in a big card. While moving there are no chips: voice only.
   Not done: Bluetooth earphone play/pause (navigator.mediaSession) starting the mic. Chrome on
   Android only sends media keys to a page that is playing audio, and it could not be checked on a
   phone here, so it is left out. */
// Loads before ask-kohra.js (alphabetical feature order): start once every script has run.
window.addEventListener("load", () => {
  const ak = Kohra.askKohra;
  const ride = document.getElementById("ride");
  if (!ak || !ride) return;
  const t = Kohra.t;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/ask-hands-free.css?v=${v}`;
  document.head.appendChild(css);

  const CHIPS = [["hf_q_fog"], ["hf_q_fuel"], ["hf_q_temp"], ["hf_q_stop"], ["hf_q_wait"]];
  const chips = document.createElement("div");
  chips.className = "hf-chips";
  ak.el.querySelector(".ak-row").before(chips);
  const hint = document.createElement("p");
  hint.className = "hf-hint";
  ak.el.querySelector(".ak-title").after(hint);
  const bar = document.createElement("div");
  bar.className = "hf-bar";
  bar.hidden = true;
  bar.setAttribute("aria-live", "assertive");
  ride.appendChild(bar);
  ak.el.classList.add("hf");

  function render() {
    hint.textContent = t("hf_tap");
    bar.textContent = t("hf_listening");
    chips.hidden = ak.moving();
    chips.replaceChildren(...CHIPS.map(([key]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "hf-chip";
      b.textContent = t(key);
      b.onclick = () => { if (!ak.busy) ak.ask(t(key)); };
      return b;
    }));
  }

  const INTERACTIVE = "button, a, input, select, textarea, summary, .leaflet-container, .cr, .ch-sos";
  ride.addEventListener("click", (ev) => {
    if (!Kohra.riding || ev.target.closest(INTERACTIVE)) return;
    const r = ride.getBoundingClientRect();
    if (ev.clientY < r.top + r.height / 2) return;
    ak.listen();
  });

  Kohra.on("ask:listening", (on) => {
    bar.hidden = !on;
    ride.classList.toggle("hf-on", on);
    if (on && navigator.vibrate) navigator.vibrate(40);
  });
  let wasMoving = null;
  Kohra.on("ride:position", () => { const m = ak.moving(); if (m !== wasMoving) { wasMoving = m; render(); } });
  Kohra.on("ride:start", () => { wasMoving = null; render(); });
  Kohra.on("ride:end", () => { bar.hidden = true; });
  Kohra.on("lang", render);
  render();
});
