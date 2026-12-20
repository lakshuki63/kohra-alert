import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { Fog } from "./Fog";
import { clamp } from "./parts";
import { C, MONO, SAFE, SANS, easeIn, easeInOut, easeOut } from "./theme";

const appear = (f: number, at: number, dur = 16, dy = 24) => ({
  opacity: interpolate(f, [at, at + dur], [0, 1], { ...clamp, easing: easeOut }),
  transform: `translateY(${interpolate(f, [at, at + dur + 6], [dy, 0], { ...clamp, easing: easeOut })}px)`,
});
const out = (f: number, a: number, b: number) => interpolate(f, [a, b], [1, 0], { ...clamp, easing: easeIn });

const Kicker: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <div style={{ fontFamily: MONO, fontWeight: 500, fontSize: 32, letterSpacing: "0.14em", color: C.orange, textTransform: "uppercase", ...style }}>{children}</div>
);

const Backdrop: React.FC<{ density?: number }> = ({ density = 0.18 }) => (
  <>
    <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, #17141a 0%, #0f0f16 55%, #07070b 100%)" }} />
    <Fog density={density} horizon={700} />
    <AbsoluteFill style={{ background: "rgba(7,7,11,0.35)" }} />
  </>
);

// ---------------- PROBLEM (18 s = 540 frames) ----------------
// Hex "districts": what an area forecast gives you
const HEX: [number, number, number][] = [];
for (let r = 0; r < 7; r++) for (let q = 0; q < 9; q++) {
  const x = q * 74 + (r % 2) * 37, y = r * 64;
  const d = Math.hypot(x - 330, y - 200);
  HEX.push([x, y, d]);
}
const hexPath = (x: number, y: number, s = 40) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    return `${x + s * Math.cos(a)},${y + s * Math.sin(a)}`;
  }).join(" ");

export const Problem: React.FC<{ q: number[]; gap: number; dur: number }> = ({ q, gap, dur }) => {
  const f = useCurrentFrame();
  const P2 = q[0] - 18; // part 2 starts just before the first question
  const mapO = out(f, P2 - 20, P2 + 4);
  const qs = [
    "If I leave at 5, will I hit dense fog?",
    "Where on my road?",
    "How fast can I safely go?",
    "Is 9 AM better?",
  ];
  const qAt = q;
  return (
    <AbsoluteFill>
      <Backdrop />
      {/* Part 1: the area forecast */}
      <AbsoluteFill style={{ opacity: mapO }}>
        <div style={{ position: "absolute", left: SAFE + 40, top: 150, ...appear(f, 4) }}>
          <Kicker>What a driver gets today</Kicker>
          <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 76, color: C.text, marginTop: 18, lineHeight: 1.1 }}>
            A district.<br />A day.
          </div>
          <div style={{ fontFamily: SANS, fontSize: 40, color: C.muted, marginTop: 26, maxWidth: 640, lineHeight: 1.35 }}>
            “Fog likely” over a whole area, for the whole day.
          </div>
        </div>
        <svg width={760} height={520} style={{ position: "absolute", left: 1000, top: 210, overflow: "visible" }}>
          {HEX.map(([x, y, d], i) => {
            const on = interpolate(f, [20 + d * 0.12, 44 + d * 0.12], [0, 1], { ...clamp, easing: easeOut });
            const fog = d < 230;
            return (
              <polygon key={i} points={hexPath(x + 40, y + 40)} fill={fog ? `rgba(244,132,52,${0.12 + 0.5 * on * (1 - d / 300)})` : "rgba(245,245,249,0.05)"}
                stroke="rgba(245,245,249,0.16)" strokeWidth={2} opacity={interpolate(f, [4 + i, 20 + i], [0, 1], clamp)} />
            );
          })}
          <g style={appear(f, 70)}>
            <rect x={210} y={170} width={330} height={84} rx={18} fill="rgba(15,15,22,0.92)" stroke="rgba(245,245,249,0.25)" />
            <text x={375} y={225} textAnchor="middle" fontFamily="IBM Plex Sans" fontWeight={600} fontSize={38} fill={C.text}>Fog likely · Thu</text>
          </g>
        </svg>
      </AbsoluteFill>

      {/* Part 2: what he actually needs */}
      <AbsoluteFill style={{ opacity: interpolate(f, [P2, P2 + 16], [0, 1], clamp) * out(f, gap - 16, gap + 4) }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 120, textAlign: "center", ...appear(f, P2) }}>
          <Kicker>What Ravi needs</Kicker>
        </div>
        <div style={{ position: "absolute", left: 200, right: 200, top: 230, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 36 }}>
          {qs.map((q, i) => (
            <div key={q} style={{ ...appear(f, qAt[i], 14, 30), padding: "40px 44px", borderRadius: 26, background: "rgba(22,22,32,0.82)", border: `1px solid ${i === 0 ? "rgba(244,132,52,0.6)" : "rgba(245,245,249,0.14)"}`, boxShadow: `0 0 50px rgba(244,132,52,${0.1 + 0.08 * Math.sin((f - qAt[i]) / 10)})`, fontFamily: SANS, fontWeight: 600, fontSize: 50, color: C.text, lineHeight: 1.2 }}>
              <span style={{ color: C.orange, fontFamily: MONO, fontSize: 36, display: "block", marginBottom: 12 }}>0{i + 1}</span>
              {q}
            </div>
          ))}
        </div>
      </AbsoluteFill>

      {/* Part 3: the gap */}
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", paddingBottom: 120, opacity: interpolate(f, [gap, gap + 20], [0, 1], clamp) * out(f, dur - 12, dur) }}>
        <div style={{ textAlign: "center", ...appear(f, gap, 18, 30) }}>
          <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 84, color: C.text, lineHeight: 1.15 }}>
            Nothing answers that for<br />
            <span style={{ background: C.grad, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>your road, your vehicle, your hour.</span>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// ---------------- HOW IT WORKS (20 s = 600 frames) ----------------
const METAR = ["VIDP 0530Z 0200 FG", "VIAG 0530Z 0050 FG", "VILK 0530Z 0800 BR", "VIAR 0530Z 0100 FG"];
export const How: React.FC<{ marks: { h2: number; h3: number; h4: number } }> = ({ marks }) => {
  const f = useCurrentFrame();
  const { h2, h3, h4 } = marks;
  const stage = (a: number, b: number) => Math.min(interpolate(f, [a, a + 18], [0, 1], { ...clamp, easing: easeOut }), interpolate(f, [b - 14, b], [1, 0.28], { ...clamp, easing: easeInOut }));
  const s1 = stage(0, h2), s2 = stage(h2, h3), s3 = stage(h3, h4), s4 = stage(h4, 640);
  const COLS = 12, ROWS = 6;
  const level = (c: number, r: number) => {
    const v = Math.sin(c * 0.7 + 1.3) * 0.5 + Math.cos(r * 0.9 + c * 0.25) * 0.5 - r * 0.12 + 0.35;
    return v > 0.7 ? C.red : v > 0.35 ? C.orange2 : v > 0.05 ? C.orange : "rgba(110,150,210,0.55)";
  };
  return (
    <AbsoluteFill>
      <Backdrop density={0.12} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 96, textAlign: "center", ...appear(f, 0) }}>
        <Kicker>How it works</Kicker>
      </div>
      {/* 1. airports */}
      <div style={{ position: "absolute", left: SAFE + 20, top: 230, width: 470, opacity: s1 }}>
        <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 52, color: C.text }}>19 airports</div>
        <div style={{ fontFamily: SANS, fontSize: 36, color: C.muted, marginTop: 6 }}>report visibility every 30 min</div>
        <div style={{ marginTop: 30, display: "flex", flexDirection: "column", gap: 14 }}>
          {METAR.map((m, i) => (
            <div key={m} style={{ ...appear(f, 20 + i * 10, 12, 14), fontFamily: MONO, fontSize: 34, color: m.includes("FG") ? C.orange : C.text, background: "rgba(22,22,32,0.8)", borderRadius: 12, padding: "10px 18px", border: "1px solid rgba(245,245,249,0.1)" }}>{m}</div>
          ))}
        </div>
        <div style={{ fontFamily: SANS, fontSize: 34, color: C.muted, marginTop: 22, ...appear(f, 70) }}>Highways have no sensors.</div>
      </div>
      {/* arrow */}
      <svg width={120} height={60} style={{ position: "absolute", left: 600, top: 470, opacity: Math.max(s2, 0.2) }}>
        <path d="M0 30 H100 M80 10 L104 30 L80 50" stroke={C.orange} strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* 2. models */}
      <div style={{ position: "absolute", left: 740, top: 300, width: 430, opacity: s2, transform: `scale(${0.94 + 0.06 * s2})` }}>
        <div style={{ borderRadius: 28, padding: "38px 36px", background: "linear-gradient(160deg, rgba(244,132,52,0.18), rgba(22,22,32,0.9))", border: "1px solid rgba(244,132,52,0.55)", boxShadow: "0 0 60px rgba(244,132,52,0.2)" }}>
          <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 54, color: C.text, lineHeight: 1.1 }}>4 XGBoost<br />models</div>
          <div style={{ fontFamily: SANS, fontSize: 34, color: C.muted, marginTop: 18, lineHeight: 1.4 }}>
            one per IMD fog level<br />16 winters of reports<br />weather features only
          </div>
        </div>
      </div>
      <svg width={120} height={60} style={{ position: "absolute", left: 1190, top: 470, opacity: Math.max(s3, 0.2) }}>
        <path d="M0 30 H100 M80 10 L104 30 L80 50" stroke={C.orange} strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* 3. every stretch x every hour */}
      <div style={{ position: "absolute", left: 1330, top: 250, width: 500, opacity: s3 }}>
        <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 46, color: C.text }}>Your road, hour by hour</div>
        <div style={{ fontFamily: SANS, fontSize: 32, color: C.muted, marginTop: 6 }}>every 10 km × every departure</div>
        <svg width={500} height={290} style={{ marginTop: 24 }}>
          {Array.from({ length: COLS * ROWS }, (_, k) => {
            const c = k % COLS, r = Math.floor(k / COLS);
            const o = interpolate(f, [h3 + 10 + c * 2 + r * 3, h3 + 22 + c * 2 + r * 3], [0, 1], clamp);
            return <rect key={k} x={c * 41} y={r * 46} width={36} height={40} rx={7} fill={level(c, r)} opacity={o} />;
          })}
        </svg>
      </div>
      {/* 4. safe speed */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 690, display: "flex", justifyContent: "center", gap: 40, alignItems: "center", opacity: s4 }}>
        <div style={{ fontFamily: SANS, fontSize: 40, color: C.muted }}>sees 50–200 m</div>
        <svg width={80} height={40}><path d="M0 20 H64 M48 4 L68 20 L48 36" stroke={C.orange} strokeWidth={5} fill="none" strokeLinecap="round" /></svg>
        <div style={{ width: 150, height: 150, borderRadius: "50%", border: `14px solid ${C.red}`, background: "#f5f5f9", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: SANS, fontWeight: 700, fontSize: 64, color: "#111" }}>30</div>
        <div style={{ fontFamily: SANS, fontSize: 40, color: C.text, maxWidth: 520, lineHeight: 1.3 }}>stop within the distance<br />you can see</div>
      </div>
    </AbsoluteFill>
  );
};

// ---------------- ARCHITECTURE (15 s = 450 frames) ----------------
type Box = { id: string; x: number; y: number; w: number; t: string; s: string; ext?: boolean };
const BOXES: Box[] = [
  { id: "phone", x: 96, y: 230, w: 300, t: "Phone", s: "English · हिन्दी" },
  { id: "amplify", x: 470, y: 230, w: 300, t: "AWS Amplify", s: "hosts the app" },
  { id: "api", x: 470, y: 420, w: 300, t: "API Gateway", s: "HTTP API" },
  { id: "lambda", x: 850, y: 420, w: 330, t: "AWS Lambda", s: "XGBoost scorer" },
  { id: "location", x: 1300, y: 200, w: 520, t: "Amazon Location", s: "road routes, places" },
  { id: "dynamo", x: 1300, y: 330, w: 520, t: "Amazon DynamoDB", s: "forecast cache, trips" },
  { id: "bedrock", x: 1300, y: 460, w: 520, t: "Bedrock Nova Lite + Polly", s: "answers, out loud" },
  { id: "meteo", x: 1300, y: 590, w: 520, t: "Open-Meteo", s: "weather forecast", ext: true },
  { id: "events", x: 96, y: 740, w: 390, t: "Amazon EventBridge", s: "every hour" },
  { id: "sweep", x: 540, y: 740, w: 390, t: "Lambda sweep", s: "re-checks saved trips" },
  { id: "sns", x: 984, y: 740, w: 390, t: "Amazon SNS", s: "driver + family email" },
];
const LINKS: [string, string][] = [
  ["phone", "amplify"], ["phone", "api"], ["api", "lambda"], ["lambda", "location"], ["lambda", "dynamo"], ["lambda", "bedrock"], ["lambda", "meteo"],
  ["events", "sweep"], ["sweep", "sns"],
];
export const Arch: React.FC<{ light: Record<string, number> }> = ({ light }) => {
  const f = useCurrentFrame();
  const B = Object.fromEntries(BOXES.map((b) => [b.id, b]));
  const center = (b: Box) => [b.x + b.w / 2, b.y + 50];
  const lit = (id: string) => interpolate(f, [light[id] ?? 9999, (light[id] ?? 9999) + 12], [0, 1], clamp);
  return (
    <AbsoluteFill>
      <Backdrop density={0.1} />
      <div style={{ position: "absolute", left: SAFE, top: 90, ...appear(f, 0) }}>
        <Kicker>Built on AWS · ap-southeast-2</Kicker>
        <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 56, color: C.text, marginTop: 10 }}>Every box is a real service</div>
      </div>
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        {LINKS.map(([a, b], i) => {
          const [x1, y1] = center(B[a]), [x2, y2] = center(B[b]);
          const p = Math.max(lit(a), 0) * lit(b);
          const len = Math.hypot(x2 - x1, y2 - y1);
          return (
            <g key={i}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(245,245,249,0.12)" strokeWidth={4} />
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={C.orange} strokeWidth={5} strokeDasharray={len} strokeDashoffset={len * (1 - p)} strokeLinecap="round" />
            </g>
          );
        })}
      </svg>
      {BOXES.map((b, i) => {
        const l = lit(b.id);
        return (
          <div key={b.id} style={{ position: "absolute", left: b.x, top: b.y, width: b.w, height: 100, borderRadius: 20, padding: "12px 22px", boxSizing: "border-box",
            background: `rgba(22,22,32,${0.86})`, border: `2px solid ${l > 0 ? `rgba(244,132,52,${0.25 + 0.7 * l})` : "rgba(245,245,249,0.14)"}`,
            boxShadow: `0 0 ${40 * l}px rgba(244,132,52,${0.35 * l})`, opacity: interpolate(f, [6 + i * 3, 20 + i * 3], [0, 1], clamp) }}>
            <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 36, color: l > 0.5 ? C.text : "rgba(245,245,249,0.8)", whiteSpace: "nowrap" }}>{b.t}</div>
            <div style={{ fontFamily: SANS, fontSize: 32, color: b.ext ? C.orange : C.muted, whiteSpace: "nowrap", marginTop: -2 }}>{b.s}</div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

// ---------------- RESULTS (12 s = 360 frames) ----------------
// Pans over the app's own "How it works" results cards (docs/img/results.png, 1608 x 1870).
export const Results: React.FC<{ live: number }> = ({ live }) => {
  const f = useCurrentFrame();
  const L = live; // frame where the narration reaches the live number
  const W = 1100, H = Math.round((W * 1870) / 1608);
  // camera: top cards (93 %), then bottom (live 41 %)
  const y = interpolate(f, [30, L - 70, L + 10, 400], [0, 0, -(H - 790), -(H - 790)], { ...clamp, easing: easeInOut });
  const sc = interpolate(f, [0, 360], [1.0, 1.05], clamp);
  return (
    <AbsoluteFill>
      <Backdrop density={0.08} />
      <div style={{ position: "absolute", left: SAFE, top: 120, width: 560, ...appear(f, 0) }}>
        <Kicker>Measured, not promised</Kicker>
        <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 120, lineHeight: 1, marginTop: 24, background: C.grad, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", opacity: interpolate(f, [10, 30], [0, 1], clamp) * out(f, L - 20, L) }}>93%</div>
        <div style={{ fontFamily: SANS, fontSize: 40, color: C.text, marginTop: 10, lineHeight: 1.3, opacity: interpolate(f, [16, 36], [0, 1], clamp) * out(f, L - 20, L) }}>of dense-fog hours warned,<br /><span style={{ color: C.muted }}>on a winter it never saw</span></div>
        <div style={{ position: "absolute", top: 76, fontFamily: SANS, fontWeight: 700, fontSize: 120, lineHeight: 1, color: C.text, opacity: interpolate(f, [L - 2, L + 18], [0, 1], clamp) }}>41%</div>
        <div style={{ position: "absolute", top: 220, fontFamily: SANS, fontSize: 40, color: C.text, lineHeight: 1.3, opacity: interpolate(f, [L + 4, L + 24], [0, 1], clamp) }}>on live forecasts,<br /><span style={{ color: C.muted }}>shown openly in the app</span></div>
      </div>
      <div style={{ position: "absolute", left: 720, top: 110, width: W, height: 790, overflow: "hidden", borderRadius: 30, border: "1px solid rgba(245,245,249,0.14)", boxShadow: "0 30px 80px rgba(0,0,0,0.5)", opacity: interpolate(f, [4, 24], [0, 1], clamp) }}>
        <Img src={staticFile("shots/results.png")} style={{ width: W, height: H, transform: `translateY(${y}px) scale(${sc})`, transformOrigin: "50% 0" }} />
      </div>
    </AbsoluteFill>
  );
};
