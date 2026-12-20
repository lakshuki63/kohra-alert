// Synthesises every sound effect in code (no samples): wind, heartbeat, whoosh, beep.
// Writes full-length 48 kHz mono stems to out/sfx/<video>-wind.wav and <video>-fx.wav.
import { mkdirSync, writeFileSync } from "node:fs";

const SR = 48000;
mkdirSync("out/sfx", { recursive: true });

// deterministic noise
let seed = 1234567;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

function writeWav(path, data) {
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(data[i] * 32767))), 44 + i * 2);
  writeFileSync(path, buf);
}
const peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
const db = (d) => Math.pow(10, d / 20);
const scale = (a, k) => { for (let i = 0; i < a.length; i++) a[i] *= k; return a; };

// state-variable band-pass, centre frequency may change every sample
function svfBand(input, fc, q) {
  const out = new Float32Array(input.length);
  let low = 0, band = 0;
  for (let i = 0; i < input.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(fc(i / SR), SR / 6)) / SR);
    const high = input[i] - low - q * band;
    band += f * high;
    low += f * band;
    out[i] = band;
  }
  return out;
}

// Wind: band-passed noise whose centre and level drift slowly (gusts), plus a low rumble.
function wind(dur) {
  const n = Math.floor(dur * SR);
  const white = Float32Array.from({ length: n }, rnd);
  const whistle = svfBand(white, (t) => 380 + 160 * Math.sin(t * 0.7) + 90 * Math.sin(t * 1.9 + 1), 0.35);
  const rumble = svfBand(white, () => 90, 0.6);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const gust = 0.55 + 0.3 * Math.sin(t * 0.45) + 0.15 * Math.sin(t * 1.3 + 2);
    out[i] = whistle[i] * gust + rumble[i] * 0.8;
  }
  return scale(out, db(-18) / rms(out)); // RMS -18 dBFS; the mix sets its level
}

// One low heartbeat: "lub" then softer "dub", sine with a falling pitch and fast decay.
function addHeartbeat(buf, at) {
  const thump = (t0, amp, f0, f1, len) => {
    let ph = 0;
    for (let i = 0; i < len * SR; i++) {
      const t = i / SR, f = f1 + (f0 - f1) * Math.exp(-t * 18);
      ph += (2 * Math.PI * f) / SR;
      const env = (1 - Math.exp(-t * 400)) * Math.exp(-t * 11);
      const k = Math.floor((t0 + t) * SR);
      if (k < buf.length) buf[k] += amp * Math.tanh(1.6 * Math.sin(ph)) * env;
    }
  };
  thump(at, 1.0, 85, 46, 0.6);
  thump(at + 0.27, 0.65, 75, 42, 0.5);
}

// Whoosh: noise through a band-pass sweeping upward, swelling to `peakAt`, then dying fast.
function addWhoosh(buf, start, len, peakAt, amp = 1) {
  const n = Math.floor(len * SR);
  const white = Float32Array.from({ length: n }, rnd);
  const sweep = svfBand(white, (t) => 250 * Math.pow(5000 / 250, Math.min(1, t / peakAt)), 0.5);
  const sweep2 = svfBand(white, (t) => 500 * Math.pow(9000 / 500, Math.min(1, t / peakAt)), 0.9);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = t < peakAt ? Math.pow(t / peakAt, 2.2) : Math.exp(-(t - peakAt) * 7);
    const k = Math.floor((start + t) * SR);
    if (k < buf.length) buf[k] += amp * (sweep[i] + 0.5 * sweep2[i]) * env * 3;
  }
}

// Two short 880 Hz sine beeps, 0.22 s apart, 0.16 s each (the same as the app's ride warning).
function addBeep(buf, at) {
  for (const off of [0, 0.22]) {
    for (let i = 0; i < 0.16 * SR; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.008) * Math.min(1, (0.16 - t) / 0.03);
      const k = Math.floor((at + off + t) * SR);
      if (k < buf.length) buf[k] += 0.6 * Math.sin(2 * Math.PI * 880 * t) * env;
    }
  }
}

function normPeak(a, d = -1) { return scale(a, db(d) / peak(a)); }

// Intro (30 s)
{
  writeWav("out/sfx/intro-wind.wav", wind(30));
  const fx = new Float32Array(30 * SR);
  addHeartbeat(fx, 7.45); // brake lights appear
  addWhoosh(fx, 20.2, 2.4, 1.35); // peaks as the phone lands (~21.55 s)
  addBeep(fx, 29.25);
  writeWav("out/sfx/intro-fx.wav", normPeak(fx));
}
// Outro (10 s)
{
  writeWav("out/sfx/outro-wind.wav", wind(10));
  const fx = new Float32Array(10 * SR);
  addWhoosh(fx, 0, 1.4, 0.9, 0.6);
  addBeep(fx, 9.2);
  writeWav("out/sfx/outro-fx.wav", normPeak(fx));
}
console.log("sfx written");
