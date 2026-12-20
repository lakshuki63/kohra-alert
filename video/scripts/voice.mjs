// Generates one MP3 per voice line with Amazon Polly (Kajal, neural, ap-southeast-2)
// plus sentence/word speech marks, using the local `aws` CLI and its configured profile.
// Writes out/voice/<id>.mp3, out/voice/<id>.marks.json and src/voice.json (timings for captions).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { lines } from "../src/lines.mjs";

const REGION = "ap-southeast-2";
const ENGINE = process.env.POLLY_ENGINE || "neural";
const OUT = "out/voice";
mkdirSync(OUT, { recursive: true });

const ssml = (l) =>
  `<speak><prosody rate="${l.rate}">${l.ssml}</prosody></speak>`;

function polly(l, extra, outfile) {
  execFileSync(
    "aws",
    [
      "polly", "synthesize-speech",
      "--region", REGION,
      "--engine", ENGINE,
      "--voice-id", "Kajal",
      "--language-code", l.lang,
      "--text-type", "ssml",
      ...extra,
      "--text", ssml(l),
      outfile,
    ],
    { stdio: ["ignore", "ignore", "inherit"] }
  );
}

// Only the line ids given on the command line are regenerated; the rest are kept from src/voice.json.
const only = process.argv.slice(2);
let result = {};
try { result = JSON.parse(readFileSync("src/voice.json", "utf8")); } catch {}
for (const l of lines) {
  if (only.length && !only.includes(l.id)) continue;
  const mp3 = `${OUT}/${l.id}.mp3`;
  const marks = `${OUT}/${l.id}.marks.json`;
  polly(l, ["--output-format", "mp3", "--sample-rate", "24000"], mp3);
  polly(l, ["--output-format", "json", "--speech-mark-types", "sentence", "word"], marks);
  const parsed = readFileSync(marks, "utf8").trim().split("\n").map((s) => JSON.parse(s));
  const dur = parseFloat(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3]).toString()
  );
  const words = parsed.filter((m) => m.type === "word").map((m) => ({ t: m.time / 1000, w: m.value }));
  // speech end = start of the trailing silence
  const det = spawnSync("ffmpeg", ["-hide_banner", "-i", mp3, "-af", "silencedetect=n=-45dB:d=0.08", "-f", "null", "-"],
    { encoding: "utf8" }).stderr;
  const starts = [...String(det).matchAll(/silence_start: ([\d.]+)/g)].map((m) => parseFloat(m[1]));
  const speechEnd = starts.length ? starts[starts.length - 1] : dur;
  // caption cues: each chunk starts at the word mark of its first word
  const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const cues = [];
  let from = 0;
  l.captions.forEach((c, i) => {
    let t = words[0]?.t ?? 0;
    if (i > 0) {
      const first = norm(c.split(/\s+/)[0]);
      const idx = words.findIndex((w, k) => k >= from && norm(w.w) === first);
      if (idx < 0) throw new Error(`${l.id}: cannot find "${first}" in speech marks`);
      t = words[idx].t;
      from = idx + 1;
    }
    cues.push({ start: t, text: c });
  });
  cues.forEach((c, i) => (c.end = i + 1 < cues.length ? cues[i + 1].start : Math.min(speechEnd + 0.35, l.end - l.start)));
  result[l.id] = { duration: dur, speechEnd, start: l.start, end: l.end, video: l.video, section: l.section, seg: l.seg, question: l.question, text: l.text, cues, words };
  const fits = l.start + speechEnd <= l.end - 0.1;
  console.log(`${l.id}  speech ${(l.start + 0.16).toFixed(2)}-${(l.start + speechEnd).toFixed(2)} s  scene ends ${l.end}  ${fits ? "fits" : "TOO LONG"}`);
}
writeFileSync("src/voice.json", JSON.stringify(result, null, 2));

// SRT per video
const ts = (x) => {
  const ms = Math.round(x * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
for (const video of [...new Set(Object.values(result).map((r) => r.video))]) {
  let n = 0;
  const srt = Object.values(result).filter((r) => r.video === video).flatMap((r) =>
    r.cues.map((c) => `${++n}\n${ts(r.start + c.start)} --> ${ts(r.start + c.end)}\n${c.text}\n`));
  writeFileSync(`out/${video}.srt`, srt.join("\n"));
}
