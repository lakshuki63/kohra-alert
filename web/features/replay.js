"use strict";
/* Foggy-morning replay (feature replay). One button replays Greater Noida -> Agra on 17 Dec 2026
   through the usual pipeline: every API call then carries replay: "2026-12-17" (app.js api()), and
   the server answers from Open-Meteo's archived day-ahead forecast for that morning with its clock
   at 03:00 (service.REPLAYS). Labelled on the result and in Ride Mode; Start ride (real GPS) is
   hidden, the demo ride stays. Any Check from the form goes back to today. */
(() => {
  const t = Kohra.t;
  const DATE = "2026-12-17";
  const DEPART = "05:00"; // dense fog starts ~40 km out: room for the co-pilot's stop offer
  const form = document.getElementById("go");
  if (!form) return;
  const v = new URL(document.querySelector('script[src^="app.js"]').src).searchParams.get("v");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `features/replay.css?v=${v}`;
  document.head.appendChild(css);

  const box = document.createElement("div");
  box.className = "rp";
  box.innerHTML = `<button type="button" class="btn secondary block rp-btn"></button><p class="hint rp-hint"></p><p class="error rp-err" role="alert" hidden></p>`;
  form.parentElement.insertBefore(box, document.getElementById("more"));
  const btn = box.querySelector(".rp-btn");

  const banner = document.createElement("div");
  banner.className = "rp-banner";
  banner.setAttribute("role", "status");
  banner.hidden = true;
  banner.innerHTML = `<span class="rp-text"></span><button type="button" class="btn secondary rp-back"></button>`;
  document.getElementById("result").prepend(banner);
  const rideTag = document.createElement("span");
  rideTag.className = "tag rp-ride";
  rideTag.hidden = true;
  document.querySelector(".ride-top")?.appendChild(rideTag);

  const day = () => new Date(`${DATE}T00:00`).toLocaleDateString(Kohra.state.lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" });
  function render() {
    btn.textContent = t("rp_btn");
    box.querySelector(".rp-hint").textContent = t("rp_hint");
    banner.querySelector(".rp-text").textContent = t("rp_banner", { date: day() });
    banner.querySelector(".rp-back").textContent = t("rp_back");
    rideTag.textContent = t("rp_banner", { date: day() });
    const on = !!Kohra.state.result?.replay;
    banner.hidden = !on;
    rideTag.hidden = !on;
    const start = document.getElementById("ride-start");
    if (start) start.hidden = on;
  }

  btn.onclick = async () => {
    const err = box.querySelector(".rp-err");
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = t("rp_loading");
    try {
      const chip = [...document.querySelectorAll("#quick .chip")].find((c) => /Agra|आगरा/.test(c.textContent));
      if (!chip) throw new Error("no preset");
      chip.click();
      const car = document.querySelector("input[name=vehicle][value=car]");
      if (car) car.checked = true;
      const mode = document.getElementById("leave-mode");
      if (mode.value !== "now") { mode.value = "now"; mode.onchange(); }
      Kohra.setReplay(DATE);
      await Kohra.check();
      const r = Kohra.state.result;
      if (!r?.replay) throw new Error("no replay");
      const i = r.departures.findIndex((d) => d.time.slice(11, 16) === DEPART);
      if (i >= 0) Kohra.select(i);
    } catch (e) {
      Kohra.setReplay(null);
      err.textContent = t("rp_error");
      err.hidden = false;
    } finally {
      btn.disabled = false;
      render();
    }
  };
  banner.querySelector(".rp-back").onclick = () => { Kohra.setReplay(null); Kohra.check(); };

  Kohra.on("forecast", render);
  Kohra.on("replay", render);
  Kohra.on("lang", render);
  render();
})();
