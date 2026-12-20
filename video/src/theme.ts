import { continueRender, delayRender, staticFile, Easing } from "remotion";

export const C = {
  bg: "#0f0f16",
  bgDeep: "#07070b",
  text: "#f5f5f9",
  muted: "rgba(245,245,249,0.72)",
  orange: "#f48434",
  orange2: "#ff571d",
  red: "#ff3b30",
  grad: "linear-gradient(90deg, #f48434 0%, #ff571d 100%)",
};
export const FPS = 30;
export const SAFE = 96;
export const SANS = "'IBM Plex Sans', 'IBM Plex Sans Devanagari', sans-serif";
export const DEVA = "'IBM Plex Sans Devanagari', 'IBM Plex Sans', sans-serif";
export const MONO = "'IBM Plex Mono', monospace";

export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1);
export const easeIn = Easing.bezier(0.55, 0, 1, 0.45);

// Load the local OFL fonts before any frame is captured.
const fonts: [string, string, string][] = [
  ["IBM Plex Sans", "fonts/ibm-plex-sans-latin-400-normal.woff2", "400"],
  ["IBM Plex Sans", "fonts/ibm-plex-sans-latin-600-normal.woff2", "600"],
  ["IBM Plex Sans", "fonts/ibm-plex-sans-latin-700-normal.woff2", "700"],
  ["IBM Plex Sans Devanagari", "fonts/ibm-plex-sans-devanagari-devanagari-400-normal.woff2", "400"],
  ["IBM Plex Sans Devanagari", "fonts/ibm-plex-sans-devanagari-devanagari-600-normal.woff2", "600"],
  ["IBM Plex Sans Devanagari", "fonts/ibm-plex-sans-devanagari-devanagari-700-normal.woff2", "700"],
  ["IBM Plex Mono", "fonts/ibm-plex-mono-latin-500-normal.woff2", "500"],
];
if (typeof document !== "undefined") {
  const handle = delayRender("fonts");
  Promise.all(
    fonts.map(([family, file, weight]) => {
      const f = new FontFace(family, `url(${staticFile(file)}) format('woff2')`, { weight });
      document.fonts.add(f);
      return f.load();
    })
  )
    .then(() => continueRender(handle))
    .catch((e) => {
      console.error(e);
      continueRender(handle);
    });
}
