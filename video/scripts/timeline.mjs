// Lays out the full ~3-minute video: section lengths from the narration, the demo cut from the
// phone recording (ffmpeg), absolute voice times, and every caption. Writes src/timeline.json,
// public/clips/demo.mp4 and out/full.srt.
// Usage: node scripts/timeline.mjs [path/to/phone.mp4]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const RAW = process.argv[2] || "../../../video-raw/phone.mp4";
const FPS = 30;
const voice = JSON.parse(readFileSync("src/voice.json", "utf8"));
mkdirSync("public/clips", { recursive: true });

// ---------- demo segments: [name, rawStart, rawEnd, speed, keepAudio, label, sub] ----------
const SEGS = [
  ["plan", 72.5, 89.0, 2.0, false, "Plan a trip", "Every stretch, at the hour you reach it"],
  ["ask1", 88.5, 98.0, 1.0, true, "Kohra Co-pilot", "Ask in plain words"],
  ["ride", 101.5, 106.4, 1.0, true, "Ride Mode", "Hands-free, in Hindi or English"],
  ["air", 109.6, 116.4, 1.0, true, "Rider Guard", "Smog and cold for two-wheelers"],
  ["fast", 122.0, 158.0, 6.0, false, "Ride Mode", "Warnings 10, 5 and 2 km ahead"],
  ["ask2", 158.5, 173.8, 1.0, true, "Ask Kohra", "Bedrock picks the tool, Polly speaks"],
  ["fog", 187.6, 192.4, 1.0, true, "In the fog", "A safe speed for his vehicle"],
  ["ask3", 196.6, 204.8, 1.0, true, "Ask Kohra", "Nearest safe place to pull in"],
  ["sos", 213.8, 219.3, 1.0, false, "SOS", "Location to family, one tap to 112"],
  ["email", 230.6, 232.4, 0.6, false, "Safe Arrival", "Family gets the live trip"],
  ["live", 245.5, 251.5, 1.5, false, "Safe Arrival", "Family sees the fog he's in"],
];
// App speech heard in the recording (raw seconds), captioned as the app
const APP = [
  [91.8, 97.4, "The app suggests leaving at 16:00 on 20 December as the best time."],
  [103.7, 104.95, "Ride started."],
  [104.97, 106.35, "I will warn you before fog."],
  [109.7, 112.6, "Very poor air for 216 kilometres."],
  [112.6, 115.8, "Wear an N95 and keep the visor down."],
  [162.0, 164.2, "Fog starts 51 km ahead,"],
  [164.2, 169.4, "from km 106 to 136, visibility 200 to 500 m."],
  [169.4, 173.6, "You reach it in about 55 minutes. It should clear by about 12:00."],
  [188.2, 192.2, "Entering fog. Slow to 65 km/h."],
  [198.7, 201.7, "You're already in fog. The nearest place to pull in"],
  [201.7, 204.7, "is Toll Plaza Karnal, 19.1 km ahead."],
];

// ---------- demo cut ----------
let t = 0;
const segs = SEGS.map(([name, a, b, speed, audio, label, sub]) => {
  const dur = (b - a) / speed;
  const s = { name, rawStart: a, rawEnd: b, speed, audio, label, sub, start: t, dur };
  t += dur;
  return s;
});
const demoDur = t;
const toDemo = (raw) => {
  for (const s of segs) if (raw >= s.rawStart && raw <= s.rawEnd) return s.start + (raw - s.rawStart) / s.speed;
  return null;
};

if (!existsSync("public/clips/demo.mp4") || process.env.RECUT) {
  const parts = segs.map((s, i) => {
    const v = `[0:v]trim=${s.rawStart}:${s.rawEnd},setpts=(PTS-STARTPTS)/${s.speed},crop=576:1196:0:46,` +
      `scale=864:1794:flags=lanczos,unsharp=5:5:0.6,fps=${FPS},format=yuv420p[v${i}]`;
    const aSrc = s.audio
      ? `[0:a]atrim=${s.rawStart}:${s.rawEnd},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${s.dur.toFixed(4)}[a${i}]`;
    return `${v};${aSrc}`;
  });
  const concat = segs.map((_, i) => `[v${i}][a${i}]`).join("") + `concat=n=${segs.length}:v=1:a=1[v][a]`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", RAW, "-filter_complex", parts.join(";") + ";" + concat,
    "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-c:a", "pcm_s16le",
    "-f", "matroska", "public/clips/demo.mkv"]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", "public/clips/demo.mkv", "-c:v", "copy", "-an", "public/clips/demo.mp4"]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", "public/clips/demo.mkv", "-vn", "-c:a", "pcm_s16le", "out/demo-app.wav"]);
  console.log("demo cut written");
}

// ---------- sections ----------
const line = (id) => voice[id];
const speechLen = (id) => line(id).speechEnd;
// Lay narration lines of a section one after another, never overlapping
function layout(ids, minGap = 0.2) {
  let end = 0;
  return ids.map((id) => {
    const l = line(id);
    const start = Math.max(l.start, end + minGap - 0.16); // 0.16 s of leading silence in each mp3
    end = start + l.speechEnd;
    return { id, start };
  });
}
const sec = [];
let at = 0;
const add = (name, dur) => { sec.push({ name, start: at, dur }); at += dur; };
add("intro", 30);
const prob = layout(["p1", "p2", "p3"]);
add("problem", Math.max(18, prob.at(-1).start + speechLen("p3") + 0.9));
const how = layout(["h1", "h2", "h3", "h4"]);
add("how", how.at(-1).start + speechLen("h4") + 0.9);
add("demo", demoDur);
const arch = layout(["a1"]);
add("arch", arch[0].start + speechLen("a1") + 1.0);
const res = layout(["r1"]);
add("results", res[0].start + speechLen("r1") + 1.2);
add("outro", 10);
const S = Object.fromEntries(sec.map((s) => [s.name, s]));

// absolute voice placements
const vo = [];
for (const [list, name] of [[prob, "problem"], [how, "how"], [arch, "arch"], [res, "results"]])
  for (const { id, start } of list) vo.push({ id, at: S[name].start + start });
let lastEnd = 0;
for (const id of ["d1", "d2", "q1", "d3", "d4", "q2", "q3", "d5", "d6"]) {
  const l = line(id);
  const seg = segs.find((s) => s.name === l.seg);
  const start = Math.max(S.demo.start + seg.start + l.start, lastEnd + 0.05);
  lastEnd = start + l.speechEnd;
  vo.push({ id, at: start, question: !!l.question });
}

// ---------- captions ----------
const cues = [];
for (const v of vo) {
  const l = line(v.id);
  l.cues.forEach((c) => {
    const end = c === l.cues.at(-1) ? l.speechEnd + 0.3 : c.end;
    cues.push({ start: v.at + c.start, end: v.at + end, text: c.text, kind: v.question ? "you" : "voice" });
  });
}
for (const [a, b, text] of APP) {
  const s = toDemo(a), e = toDemo(Math.min(b, segs.find((x) => a >= x.rawStart && a <= x.rawEnd)?.rawEnd ?? b));
  if (s == null || e == null) continue;
  cues.push({ start: S.demo.start + s, end: S.demo.start + e, text, kind: "app" });
}
// intro and outro captions come from their own lines
for (const [id, l] of Object.entries(voice)) {
  if (l.video !== "intro" && l.video !== "outro") continue;
  const base = l.video === "intro" ? 0 : S.outro.start;
  for (const c of l.cues) cues.push({ start: base + l.start + c.start, end: base + l.start + c.end, text: c.text, kind: "voice", builtIn: true });
}
cues.sort((a, b) => a.start - b.start);
// no two cues on screen at once
for (let i = 0; i + 1 < cues.length; i++) if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;

// word marks the animations sync to (absolute seconds)
const wordAt = (id, word, nth = 0) => {
  const v = vo.find((x) => x.id === id);
  const ws = line(id).words.filter((w) => w.w.toLowerCase().replace(/[^a-z0-9]/g, "") === word);
  return ws[nth] ? v.at + ws[nth].t : null;
};
const marks = {
  problem: { q: [wordAt("p2", "if"), wordAt("p2", "where"), wordAt("p2", "how"), wordAt("p2", "is")], gap: wordAt("p3", "nothing") },
  results: { live: wordAt("r1", "live") },
  how: { h2: vo.find((x) => x.id === "h2").at, h3: vo.find((x) => x.id === "h3").at, h4: vo.find((x) => x.id === "h4").at },
  arch: {
    phone: wordAt("a1", "aws"), amplify: wordAt("a1", "amplify"), api: wordAt("a1", "api"), lambda: wordAt("a1", "lambda"),
    meteo: wordAt("a1", "model"), location: wordAt("a1", "location"), dynamo: wordAt("a1", "dynamo"), bedrock: wordAt("a1", "bedrock"),
    events: wordAt("a1", "eventbridge"), sweep: wordAt("a1", "saved"), sns: wordAt("a1", "sns"),
  },
};

const total = at;
const timeline = { fps: FPS, total, sections: sec, segs, vo, cues, marks };
writeFileSync("src/timeline.json", JSON.stringify(timeline, null, 1));

const ts = (x) => {
  const ms = Math.round(x * 1000), p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
writeFileSync("out/full.srt", cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.kind === "app" ? "[App] " : ""}${c.text}\n`).join("\n"));
console.log(sec.map((s) => `${s.name} ${s.start.toFixed(1)}-${(s.start + s.dur).toFixed(1)}`).join("\n"));
console.log("total", total.toFixed(1), "s");
