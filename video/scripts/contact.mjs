// Renders one still per scene and tiles them into out/contact-sheet.png (3 x 2).
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

const frames = (process.argv[2] || "75,232,372,600,760,868").split(",").map(Number);
const id = process.argv[3] || "Intro";
mkdirSync("out/stills", { recursive: true });
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const composition = await selectComposition({ serveUrl, id });
const files = [];
for (const frame of frames) {
  const output = `out/stills/${id}-${frame}.png`;
  await renderStill({ serveUrl, composition, frame, output });
  files.push(output);
  console.log("still", output);
}
if (files.length === 6) {
  const inputs = files.flatMap((f) => ["-i", f]);
  const scaled = files.map((_, i) => `[${i}]scale=960:540[s${i}]`).join(";");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex",
    `${scaled};[s0][s1][s2][s3][s4][s5]xstack=inputs=6:layout=0_0|960_0|1920_0|0_540|960_540|1920_540`,
    `out/${id === "Intro" ? "contact-sheet" : id.toLowerCase() + "-contact-sheet"}.png`]);
  console.log("contact sheet written");
}
