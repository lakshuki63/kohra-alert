"use strict";
/* Bike buzz: on a bike the phone sits in a pocket or on the bars and the wind drowns the voice,
   so each Ride Mode warning also vibrates. Dense fog (or a pull-over stop): long-long-long.
   Slow down (moderate fog): short-short. Does nothing where navigator.vibrate is missing
   (iPhone Safari) or the vehicle is not a bike. Plan tab: a note on hearing warnings
   through a helmet Bluetooth speaker. */
(() => {
  const t = Kohra.t;
  const DENSE = [700, 250, 700, 250, 700];
  const SLOW = [180, 120, 180];
  const can = typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
  let bike = false;

  /* The pattern for one warning, or null for no buzz. Pure, so it is easy to check. */
  function pattern(w) {
    if (!w || w.kind === "leave") return null;
    const z = w.zone || {};
    if (w.kind === "pullover" || z.stop || (z.band != null && z.band <= 1)) return DENSE;
    return SLOW;
  }

  const note = document.createElement("section");
  note.className = "panel bb";
  note.hidden = true;
  document.getElementById("plan-extras")?.prepend(note);
  const rideNote = document.createElement("p");
  rideNote.className = "ride-status bb-ride";
  rideNote.hidden = true;
  document.getElementById("ride-extras")?.appendChild(rideNote);

  function render() {
    const isBike = Kohra.state.result?.vehicle === "bike";
    note.hidden = !isBike;
    if (isBike) {
      note.replaceChildren();
      const h = document.createElement("h2");
      h.className = "panel-title";
      h.textContent = t("bb_title");
      const p1 = document.createElement("p");
      p1.textContent = t("bb_speaker");
      const p2 = document.createElement("p");
      p2.className = "hint";
      p2.textContent = can ? t("bb_buzz") : t("bb_no_buzz");
      note.append(h, p1, p2);
    }
    rideNote.hidden = !(Kohra.state.riding && bike);
    rideNote.textContent = can ? t("bb_ride") : t("bb_ride_no");
  }

  Kohra.on("ride:start", ({ vehicle }) => { bike = vehicle === "bike"; render(); });
  Kohra.on("ride:end", () => { if (bike && can) navigator.vibrate(0); bike = false; render(); });
  Kohra.on("ride:warning", (w) => {
    if (!bike || !can) return;
    const p = pattern(w);
    if (p) navigator.vibrate(p);
  });
  Kohra.on("forecast", render);
  Kohra.on("lang", render);
  Kohra.bikeBuzz = { pattern };
  render();
})();
