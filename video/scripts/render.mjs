// Renders the silent video with Remotion, then muxes the mixed audio with ffmpeg.
// Usage: node scripts/render.mjs [Intro|Outro ...]
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { execFileSync } from "node:child_process";
import path from "node:path";

const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["Intro", "Outro"];
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
for (const id of ids) {
  const name = id.toLowerCase();
  const composition = await selectComposition({ serveUrl, id });
  const silent = `out/${name}-silent.mp4`;
  let last = -1;
  await renderMedia({
    serveUrl, composition, codec: "h264", crf: 16, pixelFormat: "yuv420p", muted: true, outputLocation: silent,
    onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== last) { last = p; console.log(`${id} ${p * 10}%`); } },
  });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", silent, "-i", `out/${name}-mix.wav`,
    "-map", "0:v", "-map", "1:a", "-vf", "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p",
    "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
    "-shortest", "-movflags", "+faststart", `out/${name}.mp4`]);
  console.log("wrote", `out/${name}.mp4`);
}
