// Sound for the full video: a synthesised bed (wind + a soft sine pad, ducked under the demo),
// whooshes at section changes, the intro/outro mixes, every narration line, and the app's own
// voice from the phone recording. Normalised to -14 LUFS. Writes out/full-mix.wav.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const T = JSON.parse(readFileSync("src/timeline.json", "utf8"));
const SR = 48000, LEN = T.total;
const N = Math.ceil(LEN * SR);
const sec = Object.fromEntries(T.sections.map((s) => [s.name, s]));
let seed = 98765;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
const db = (d) => Math.pow(10, d / 20);

function writeWav(path, data) {
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(data[i] * 32767))), 44 + i * 2);
  writeFileSync(path, buf);
}
function svf(input, fc, q) {
  const out = new Float32Array(input.length);
  let low = 0, band = 0;
  for (let i = 0; i < input.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(fc(i / SR), SR / 6)) / SR);
    const high = input[i] - low - q * band;
    band += f * high; low += f * band; out[i] = band;
  }
  return out;
}

// level automation (dB) for the bed: silent under intro/outro (they carry their own), ducked in the demo
const bedGain = (t) => {
  const pts = [
    [0, -80], [sec.problem.start - 0.6, -80], [sec.problem.start + 1.2, 0],
    [sec.demo.start - 0.5, 0], [sec.demo.start + 1, -9], [sec.arch.start - 1, -9], [sec.arch.start + 0.8, 0],
    [sec.outro.start - 1.2, 0], [sec.outro.start + 0.6, -80], [LEN, -80],
  ];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, x] = pts[i], [b, y] = pts[i + 1];
    if (t >= a && t <= b) return x + ((y - x) * (t - a)) / Math.max(1e-6, b - a);
  }
  return -80;
};

const bed = new Float32Array(N);
{
  const white = Float32Array.from({ length: N }, rnd);
  const wind = svf(white, (t) => 360 + 140 * Math.sin(t * 0.6) + 80 * Math.sin(t * 1.7 + 1), 0.35);
  // pad: A minor add9, slow swell, gently detuned pairs
  const notes = [110, 164.81, 220, 261.63, 329.63, 246.94];
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    let p = 0;
    notes.forEach((f, k) => {
      const sw = 0.55 + 0.45 * Math.sin(t * (0.11 + k * 0.03) + k);
      p += sw * (Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * f * 1.003 * t + k)) / (k < 2 ? 1.4 : 2.2);
    });
    bed[i] = (wind[i] * 2.2 + p * 0.045) * db(bedGain(t));
  }
}
// whooshes at section changes
const fx = new Float32Array(N);
for (const name of ["problem", "how", "demo", "arch", "results", "outro"]) {
  const peakAt = sec[name].start, len = 1.6, start = peakAt - 1.1;
  const n = Math.floor(len * SR);
  const white = Float32Array.from({ length: n }, rnd);
  const sw = svf(white, (t) => 300 * Math.pow(6000 / 300, Math.min(1, t / 1.1)), 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = t < 1.1 ? Math.pow(t / 1.1, 2.2) : Math.exp(-(t - 1.1) * 8);
    const k = Math.floor((start + t) * SR);
    if (k >= 0 && k < N) fx[k] += sw[i] * env * 2.4;
  }
}
const peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const bedRms = Math.sqrt(bed.reduce((s, x) => s + x * x, 0) / N);
writeFileSync; // keep linter quiet
const bScale = db(-20) / Math.max(1e-9, bedRms * 1.6);
for (let i = 0; i < N; i++) bed[i] *= bScale;
const fScale = db(-3) / peak(fx);
for (let i = 0; i < N; i++) fx[i] *= fScale;
writeWav("out/sfx/full-bed.wav", bed);
writeWav("out/sfx/full-fx.wav", fx);

// loudness helper
const lufs = (file, extra = []) => {
  const e = spawnSync("ffmpeg", ["-hide_banner", "-i", file, ...extra, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  return parseFloat(e.slice(e.lastIndexOf("Integrated loudness")).match(/I:\s+(-?[\d.]+)/)[1]);
};
const voI = lufs("out/voice/h3.mp3");
const appI = lufs("out/demo-app.wav");
const appGain = voI - appI - 1; // app voice a touch under the narration
console.log(`narration ${voI} LUFS, app recording ${appI} LUFS -> app gain ${appGain.toFixed(1)} dB`);

const inputs = ["-i", "out/sfx/full-bed.wav", "-i", "out/sfx/full-fx.wav", "-i", "out/intro-mix.wav", "-i", "out/outro-mix.wav", "-i", "out/demo-app.wav"];
T.vo.forEach((v) => inputs.push("-i", `out/voice/${v.id}.mp3`));
const ms = (s) => Math.round(s * 1000);
const parts = [
  "[0]volume=-22dB,aresample=48000,aformat=channel_layouts=stereo[bed]",
  "[1]volume=-16dB,aresample=48000,aformat=channel_layouts=stereo[fx]",
  "[2]volume=-7.1dB,aresample=48000,aformat=channel_layouts=stereo[in]",
  `[3]volume=-8.4dB,aresample=48000,aformat=channel_layouts=stereo,adelay=${ms(sec.outro.start)}:all=1[out]`,
  `[4]volume=${appGain.toFixed(2)}dB,aresample=48000,aformat=channel_layouts=stereo,adelay=${ms(sec.demo.start)}:all=1[app]`,
  ...T.vo.map((v, i) => `[${i + 5}]volume=0dB,aresample=48000,aformat=channel_layouts=stereo,adelay=${ms(v.at)}:all=1[v${i}]`),
];
const ins = "[bed][fx][in][out][app]" + T.vo.map((_, i) => `[v${i}]`).join("");
const pre = `${parts.join(";")};${ins}amix=inputs=${T.vo.length + 5}:normalize=0:duration=longest,atrim=0:${LEN.toFixed(3)}`;
const m = spawnSync("ffmpeg", ["-hide_banner", ...inputs, "-filter_complex", `${pre},ebur128`, "-f", "null", "-"], { encoding: "utf8" }).stderr;
const rawI = parseFloat(m.slice(m.lastIndexOf("Integrated loudness")).match(/I:\s+(-?[\d.]+)/)[1]);
execFileSync("ffmpeg", ["-hide_banner", "-y", "-loglevel", "error", ...inputs, "-filter_complex",
  `${pre},volume=${(-14 - rawI).toFixed(2)}dB,alimiter=limit=0.84:level=false,aresample=48000`, "-t", LEN.toFixed(3), "out/full-mix.wav"]);
console.log(`full mix: raw ${rawI} LUFS -> -14 target; final`, lufs("out/full-mix.wav"), "LUFS");
