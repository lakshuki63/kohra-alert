/* Theme toggle: dark (default) or light, saved in localStorage "kohra-theme".
   The inline script in <head> applies the saved theme before first paint; this file only
   wires the header button. aria-pressed = dark mode on. */
(() => {
  const btn = document.getElementById("theme");
  if (!btn) return;
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  function apply(theme) {
    root.dataset.theme = theme;
    btn.setAttribute("aria-pressed", String(theme === "dark"));
    if (meta) meta.content = theme === "dark" ? "#0f0f16" : "#f3f1ec";
  }

  apply(root.dataset.theme === "light" ? "light" : "dark");

  // start the looping decoration only after load, when the main thread is free (style.css html.ready)
  const ready = () => (window.requestIdleCallback || setTimeout)(() => root.classList.add("ready"), { timeout: 2500 });
  if (document.readyState === "complete") ready();
  else addEventListener("load", ready, { once: true });

  btn.addEventListener("click", () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    if (!reduce.matches) {
      root.classList.add("theme-anim");
      setTimeout(() => root.classList.remove("theme-anim"), 400);
    }
    apply(next);
    try { localStorage.setItem("kohra-theme", next); } catch (_) { /* private mode: this visit only */ }
  });
})();
