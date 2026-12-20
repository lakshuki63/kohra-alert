// Mixes voice (0 dB), wind (-24 dB) and effects (-14 dB) per video, fades in/out,
// then normalises to -14 LUFS (two-pass loudnorm). Writes out/<video>-mix.wav.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const voice = JSON.parse(readFileSync("src/voice.json", "utf8"));
const LEN = { intro: 30, outro: 10 };

for (const video of ["intro", "outro"]) {
  const len = LEN[video];
  const lines = Object.entries(voice).filter(([, v]) => v.video === video);
  const inputs = ["-i", `out/sfx/${video}-wind.wav`, "-i", `out/sfx/${video}-fx.wav`];
  lines.forEach(([id]) => inputs.push("-i", `out/voice/${id}.mp3`));
  const parts = [
    "[0]volume=-24dB,aresample=48000[w]",
    "[1]volume=-14dB,aresample=48000[f]",
    ...lines.map(([, v], i) => {
      const ms = Math.round(v.start * 1000);
      return `[${i + 2}]aresample=48000,adelay=${ms}:all=1[v${i}]`;
    }),
  ];
  const mixIn = "[w][f]" + lines.map((_, i) => `[v${i}]`).join("");
  const pre = `${parts.join(";")};${mixIn}amix=inputs=${lines.length + 2}:normalize=0:duration=longest,` +
    `atrim=0:${len},afade=t=in:st=0:d=0.8,afade=t=out:st=${len - 0.6}:d=0.6,pan=stereo|c0=c0|c1=c0`;

  // pass 1: measure integrated loudness of the raw mix
  const m = spawnSync("ffmpeg", ["-hide_banner", ...inputs, "-filter_complex", `${pre},ebur128`, "-f", "null", "-"],
    { encoding: "utf8" }).stderr;
  const rawI = parseFloat(m.slice(m.lastIndexOf("Integrated loudness")).match(/I:\s+(-?[\d.]+)/)[1]);
  const gain = -14 - rawI;
  // pass 2: gain to -14 LUFS, soft limiter for peaks, stereo
  execFileSync("ffmpeg", ["-hide_banner", "-y", "-loglevel", "error", ...inputs, "-filter_complex",
    `${pre},volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:level=false,aresample=48000`,
    "-t", String(len), `out/${video}-mix.wav`]);
  const check = spawnSync("ffmpeg", ["-hide_banner", "-i", `out/${video}-mix.wav`, "-af", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8" }).stderr;
  const sum = check.slice(check.lastIndexOf("Integrated loudness"));
  console.log(`${video}: raw ${rawI} LUFS, gain ${gain.toFixed(1)} dB ->`, sum.match(/I:\s+(-?[\d.]+)/)[1], "LUFS, true peak", sum.match(/Peak:\s+(-?[\d.]+)/)?.[1], "dBFS");
}
