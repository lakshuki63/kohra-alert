import React from "react";
import { AbsoluteFill, Img, interpolate, interpolateColors, staticFile, useCurrentFrame } from "remotion";
import voice from "./voice.json";
import { Fog } from "./Fog";
import { Captions, Glow, Road, Title, Vignette, clamp } from "./parts";
import { C, DEVA, MONO, SAFE, SANS, easeIn, easeInOut, easeOut } from "./theme";

// Scene boundaries (frames at 30 fps)
export const S = { s1: 0, s2: 120, s3: 270, s4: 420, s5: 630, s6: 780, end: 900 };

type Word = { t: number; w: string };
const wordFrame = (id: string, word: string) => {
  const l = (voice as Record<string, { start: number; words: Word[] }>)[id];
  const w = l.words.find((x) => x.w.toLowerCase().replace(/[^a-z]/g, "") === word);
  return Math.round((l.start + (w ? w.t : 0)) * 30);
};

const fadeIO = (f: number, a: number, b: number, c: number, d: number) =>
  Math.min(interpolate(f, [a, b], [0, 1], { ...clamp, easing: easeOut }), interpolate(f, [c, d], [1, 0], { ...clamp, easing: easeIn }));

const kf = (f: number, xs: number[], ys: number[]) => interpolate(f, xs, ys, { ...clamp, easing: easeInOut });

// ---------- Scene 1: 5:00 AM, far headlights ----------
const Typed: React.FC<{ f: number }> = ({ f }) => {
  const text = "5:00 AM · Yamuna Expressway";
  const n = Math.max(0, Math.min(text.length, Math.floor((f - 3) / 1.4)));
  const blink = Math.floor(f / 8) % 2 === 0 || n < text.length;
  return (
    <div style={{ position: "absolute", left: SAFE, top: SAFE + 24, fontFamily: MONO, fontWeight: 500, fontSize: 52, color: C.text, letterSpacing: "0.02em", opacity: fadeIO(f, -1, 0, 108, 126), whiteSpace: "pre" }}>
      {text.slice(0, n)}
      <span style={{ display: "inline-block", width: 26, height: 54, marginLeft: 4, transform: "translateY(9px)", background: C.orange, opacity: blink ? 1 : 0 }} />
    </div>
  );
};

const FarHeadlights: React.FC<{ f: number }> = ({ f }) => {
  const grow = interpolate(f, [0, 150], [1, 1.6], clamp);
  const o = fadeIO(f, -1, 0, 135, 170) * (0.75 + 0.25 * Math.sin(f * 0.37) * Math.sin(f * 0.11));
  return (
    <>
      <Glow x={960 - 15 * grow} y={556 + 4 * grow} r={4 * grow} color="rgba(255,236,200,0.9)" o={o} />
      <Glow x={960 + 15 * grow} y={556 + 4 * grow} r={4 * grow} color="rgba(255,236,200,0.9)" o={o} />
    </>
  );
};

// ---------- Scene 2: visibility meter, brake lights ----------
const BRAKE = 223;
const visibility = (f: number) => {
  if (f < 192) return interpolate(f, [126, 186], [1000, 200], { ...clamp, easing: easeInOut });
  return interpolate(f, [194, BRAKE + 2], [200, 50], { ...clamp, easing: easeOut });
};
const Meter: React.FC<{ f: number }> = ({ f }) => {
  const v = visibility(f);
  const shown = v > 100 ? Math.round(v / 10) * 10 : Math.round(v);
  const col = interpolateColors(v, [50, 200, 1000], [C.red, C.orange, C.text]);
  const frac = (Math.log10(v) - Math.log10(20)) / (Math.log10(1000) - Math.log10(20));
  const o = fadeIO(f, 118, 134, 258, 276);
  const y = interpolate(f, [118, 140], [30, 0], { ...clamp, easing: easeOut });
  return (
    <div style={{ position: "absolute", left: SAFE, top: SAFE, opacity: o, transform: `translateY(${y}px)` }}>
      <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 34, letterSpacing: "0.22em", color: C.muted }}>VISIBILITY</div>
      <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 200, lineHeight: 1, color: col, fontVariantNumeric: "tabular-nums", marginTop: 8, textShadow: `0 0 40px ${col}55` }}>
        {shown}
        <span style={{ fontSize: 88, marginLeft: 16, fontWeight: 600 }}>m</span>
      </div>
      <div style={{ width: 640, height: 12, borderRadius: 6, background: "rgba(245,245,249,0.14)", marginTop: 22, overflow: "hidden" }}>
        <div style={{ width: `${Math.max(2, frac * 100)}%`, height: "100%", borderRadius: 6, background: col }} />
      </div>
    </div>
  );
};

const Truck: React.FC<{ f: number }> = ({ f }) => {
  if (f < BRAKE) return null;
  const k = f - BRAKE;
  const o = interpolate(k, [0, 3], [0, 1], clamp) * interpolate(f, [258, 280], [1, 0], clamp);
  const s = interpolate(k, [0, 10], [0.9, 1], { ...clamp, easing: easeOut });
  const flick = 0.88 + 0.12 * Math.sin(k * 0.9);
  return (
    <AbsoluteFill style={{ opacity: o, transform: `scale(${s})`, transformOrigin: "960px 640px" }}>
      <div style={{ position: "absolute", left: 640, top: 430, width: 640, height: 350, borderRadius: 10, filter: "blur(2px)", background: "linear-gradient(180deg, rgba(14,14,20,0.25) 0%, rgba(12,12,18,0.92) 40%, #0b0b10 100%)" }} />
      <div style={{ position: "absolute", left: 660, top: 760, width: 600, height: 40, background: "#08080c", borderRadius: 6 }} />
      <div style={{ position: "absolute", left: 600, top: 400, width: 720, height: 420, borderRadius: 40, background: "radial-gradient(ellipse at 50% 30%, rgba(150,155,178,0.42) 0%, rgba(150,155,178,0.12) 60%, rgba(150,155,178,0) 80%)", filter: "blur(6px)" }} />
      <Glow x={720} y={712} r={26} color={`rgba(255,40,30,${0.95 * flick})`} core="#ffd0c8" o={1} />
      <Glow x={1200} y={712} r={26} color={`rgba(255,40,30,${0.95 * flick})`} core="#ffd0c8" o={1} />
    </AbsoluteFill>
  );
};

// ---------- Scene 3: 34,262 ----------
const Counter: React.FC<{ f: number }> = ({ f }) => {
  const n = Math.round(interpolate(f, [S.s3 + 6, S.s3 + 100], [0, 34262], { ...clamp, easing: easeOut }));
  const o = fadeIO(f, S.s3, S.s3 + 14, S.s4 - 12, S.s4 + 4);
  const sc = interpolate(f, [S.s3, S.s4], [0.96, 1.02], clamp);
  const lo = fadeIO(f, S.s3 + 14, S.s3 + 34, S.s4 - 12, S.s4 + 4);
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", paddingBottom: 140 }}>
      <div style={{ opacity: o, transform: `scale(${sc})`, fontFamily: SANS, fontWeight: 700, fontSize: 280, lineHeight: 1, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em", background: C.grad, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", filter: "drop-shadow(0 0 40px rgba(255,90,30,0.45))", padding: "0 20px 12px" }}>
        {n.toLocaleString("en-US")}
      </div>
      <div style={{ opacity: lo, marginTop: 28, fontFamily: SANS, fontSize: 42, color: C.muted, textAlign: "center" }}>
        road accidents caused by fog and mist in 2022 · MoRTH
      </div>
    </AbsoluteFill>
  );
};

// ---------- Scene 4: Ravi's dairy van ----------
const Van: React.FC<{ f: number }> = ({ f }) => {
  const rot = f * 14;
  const bob = Math.sin(f * 0.9) * 1.5;
  const wheel = (cx: number) => (
    <g transform={`translate(${cx},252)`}>
      <circle r={46} fill="#0c0c11" />
      <circle r={24} fill="#3b3e4d" />
      <g transform={`rotate(${rot})`} stroke="#1a1b23" strokeWidth={5}>
        <line x1={-22} y1={0} x2={22} y2={0} />
        <line x1={0} y1={-22} x2={0} y2={22} />
      </g>
      <circle r={6} fill="#5a5e70" />
    </g>
  );
  return (
    <svg width={1300} height={320} viewBox="0 0 1300 320" style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id="beam" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="rgba(255,236,200,0.55)" />
          <stop offset="1" stopColor="rgba(255,236,200,0)" />
        </linearGradient>
        <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a3d4d" />
          <stop offset="1" stopColor="#23252f" />
        </linearGradient>
      </defs>
      <polygon points="552,192 1300,110 1300,300 552,206" fill="url(#beam)" />
      <g transform={`translate(0,${bob})`}>
        <rect x={0} y={24} width={384} height={208} rx={14} fill="url(#body)" stroke="rgba(255,255,255,0.10)" strokeWidth={2} />
        <path d="M380 82 L470 82 L546 150 L556 232 L380 232 Z" fill="url(#body)" stroke="rgba(255,255,255,0.10)" strokeWidth={2} />
        <path d="M396 98 L462 98 L522 150 L396 150 Z" fill="rgba(170,185,210,0.28)" />
        <rect x={378} y={226} width={182} height={16} rx={6} fill="#16171e" />
        {/* milk can on the side panel */}
        <g transform="translate(150,70)" fill="none" stroke="rgba(245,245,249,0.55)" strokeWidth={5} strokeLinejoin="round">
          <path d="M22 0 H58 V14 L72 32 V112 Q72 122 62 122 H18 Q8 122 8 112 V32 L22 14 Z" />
          <line x1={8} y1={58} x2={72} y2={58} />
        </g>
        <rect x={20} y={196} width={344} height={8} rx={4} fill={C.orange} opacity={0.85} />
        <rect x={0} y={176} width={10} height={26} rx={3} fill="#ff3b30" />
      </g>
      {wheel(96)}
      {wheel(452)}
      <circle cx={552} cy={198} r={9} fill="#fff3dc" />
    </svg>
  );
};

const SideRoad: React.FC<{ f: number }> = ({ f }) => {
  const x = -(f * 22) % 240;
  const posts = -(f * 22) % 520;
  const trees = -(f * 6) % 700;
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, #12131c 0%, #1b1d28 58%, #101018 60%, #0b0b10 100%)" }} />
      {Array.from({ length: 5 }, (_, i) => (
        <svg key={i} width={300} height={260} style={{ position: "absolute", left: trees + i * 700 - 100, top: 360, opacity: 0.5 }}>
          <path d="M150 20 C110 40 70 90 80 150 C60 170 70 210 120 214 L140 214 L140 260 L160 260 L160 214 L180 214 C230 210 240 170 220 150 C230 90 190 40 150 20 Z" fill="#191b25" />
        </svg>
      ))}
      <div style={{ position: "absolute", left: 0, right: 0, top: 690, height: 150, background: "#14141c" }} />
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} style={{ position: "absolute", left: x + i * 240, top: 760, width: 120, height: 8, borderRadius: 4, background: "rgba(236,232,220,0.55)" }} />
      ))}
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} style={{ position: "absolute", left: posts + i * 520, top: 610, width: 14, height: 80, borderRadius: 3, background: "#2a2c38" }}>
          <div style={{ position: "absolute", top: 8, left: 0, width: 14, height: 12, background: C.orange, opacity: 0.7 }} />
        </div>
      ))}
    </AbsoluteFill>
  );
};

const Question: React.FC<{ f: number; at: number; x: number; y: number; text: string }> = ({ f, at, x, y, text }) => {
  const o = fadeIO(f, at, at + 14, S.s5 - 4, S.s5 + 10);
  const dy = interpolate(f, [at, at + 20], [46, 0], { ...clamp, easing: easeOut }) - Math.max(0, f - at) * 0.25;
  const glow = 0.45 + 0.2 * Math.sin((f - at) * 0.15);
  return (
    <div style={{ position: "absolute", left: x, top: y, opacity: o, transform: `translateY(${dy}px)`, fontFamily: SANS, fontWeight: 600, fontSize: 68, color: C.text, whiteSpace: "nowrap", textShadow: `0 0 26px rgba(244,132,52,${glow}), 0 0 60px rgba(255,87,29,${glow * 0.6}), 0 2px 6px rgba(0,0,0,0.6)` }}>
      {text}
    </div>
  );
};

const ForecastCard: React.FC<{ f: number; at: number }> = ({ f, at }) => {
  const o = fadeIO(f, at, at + 14, S.s5 - 4, S.s5 + 10);
  const dx = interpolate(f, [at, at + 18], [-30, 0], { ...clamp, easing: easeOut });
  return (
    <div style={{ position: "absolute", left: SAFE, top: SAFE, opacity: o, transform: `translateX(${dx}px)`, display: "flex", alignItems: "center", gap: 20, padding: "20px 30px", borderRadius: 20, background: "rgba(22,22,32,0.78)", border: "1px solid rgba(245,245,249,0.16)", boxShadow: "0 10px 40px rgba(0,0,0,0.4)" }}>
      <svg width={52} height={40} viewBox="0 0 52 40" fill="none" stroke={C.orange} strokeWidth={4} strokeLinecap="round">
        <path d="M4 8 Q14 2 24 8 T44 8" />
        <path d="M8 20 Q18 14 28 20 T48 20" />
        <path d="M4 32 Q14 26 24 32 T44 32" />
      </svg>
      <div style={{ fontFamily: SANS, fontWeight: 600, fontSize: 40, color: C.text }}>Fog likely · western UP</div>
    </div>
  );
};

// ---------- Scene 5: phone + route map ----------
const ROUTE: [number, number][] = [
  [110, 100], [210, 170], [300, 215], [380, 280], [470, 330], [560, 380], [640, 445], [740, 500], [860, 560],
];
const STRETCH_COL = [C.orange, C.orange, C.orange2, C.red, C.orange2, C.orange, C.red, C.orange];

const Phone: React.FC<{ f: number }> = ({ f }) => {
  const y = interpolate(f, [S.s5 + 8, S.s5 + 42], [900, 0], { ...clamp, easing: easeOut });
  const o = fadeIO(f, S.s5 + 8, S.s5 + 20, S.s6 - 10, S.s6 + 8);
  const W = 340, H = Math.round((W * 1688) / 780);
  return (
    <div style={{ position: "absolute", left: 250, top: 104, opacity: o, transform: `translateY(${y}px) rotate(${interpolate(f, [S.s5 + 8, S.s5 + 42], [-4, 0], clamp)}deg)` }}>
      <div style={{ padding: 13, borderRadius: 58, background: "linear-gradient(160deg,#2b2c38,#16161e)", boxShadow: "0 40px 90px rgba(0,0,0,0.6), 0 0 0 2px rgba(255,255,255,0.08), 0 0 80px rgba(244,132,52,0.18)" }}>
        <div style={{ width: W, height: H, borderRadius: 46, overflow: "hidden", position: "relative", background: C.bg }}>
          <Img src={staticFile("plan.png")} style={{ width: W, height: H, display: "block" }} />
          <div style={{ position: "absolute", top: 10, left: W / 2 - 50, width: 100, height: 28, borderRadius: 14, background: "#000" }} />
        </div>
      </div>
    </div>
  );
};

const RouteMap: React.FC<{ f: number }> = ({ f }) => {
  const o = fadeIO(f, S.s5 + 20, S.s5 + 40, S.s6 - 10, S.s6 + 8);
  const dx = interpolate(f, [S.s5 + 20, S.s5 + 44], [50, 0], { ...clamp, easing: easeOut });
  const start = S.s5 + 50;
  const step = 10;
  const pts = ROUTE.map(([x, y]) => `${x},${y}`).join(" ");
  return (
    <div style={{ position: "absolute", left: 800, top: 150, width: 1024, height: 680, opacity: o, transform: `translateX(${dx}px)`, borderRadius: 32, background: "linear-gradient(160deg, rgba(26,27,38,0.92), rgba(14,14,21,0.92))", border: "1px solid rgba(245,245,249,0.12)", overflow: "hidden" }}>
      <svg width={1024} height={680} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="7" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        {Array.from({ length: 12 }, (_, i) => (
          <line key={`v${i}`} x1={i * 90} y1={0} x2={i * 90} y2={680} stroke="rgba(245,245,249,0.04)" strokeWidth={2} />
        ))}
        {Array.from({ length: 8 }, (_, i) => (
          <line key={`h${i}`} x1={0} y1={i * 90} x2={1024} y2={i * 90} stroke="rgba(245,245,249,0.04)" strokeWidth={2} />
        ))}
        <path d="M60 40 C180 160 140 300 330 360 S 600 520 760 660" fill="none" stroke="rgba(110,140,190,0.22)" strokeWidth={10} strokeLinecap="round" />
        <path d="M0 300 L300 215 M560 380 L1024 300 M640 445 L520 680" stroke="rgba(245,245,249,0.07)" strokeWidth={6} fill="none" />
        <polyline points={pts} fill="none" stroke="rgba(245,245,249,0.18)" strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
        {ROUTE.slice(0, -1).map(([x1, y1], i) => {
          const [x2, y2] = ROUTE[i + 1];
          const len = Math.hypot(x2 - x1, y2 - y1);
          const p = interpolate(f, [start + i * step, start + i * step + 12], [0, 1], { ...clamp, easing: easeInOut });
          return (
            <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={STRETCH_COL[i]} strokeWidth={14} strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - p)} filter="url(#glow)" opacity={p > 0 ? 1 : 0} />
          );
        })}
        <circle cx={ROUTE[0][0]} cy={ROUTE[0][1]} r={13} fill={C.text} />
        <circle cx={ROUTE[8][0]} cy={ROUTE[8][1]} r={13} fill={C.text} opacity={interpolate(f, [start + 70, start + 80], [0.35, 1], clamp)} />
      </svg>
      <div style={{ position: "absolute", left: 140, top: 66, fontFamily: SANS, fontWeight: 600, fontSize: 38, color: C.text }}>Delhi</div>
      <div style={{ position: "absolute", left: 770, top: 590, fontFamily: SANS, fontWeight: 600, fontSize: 38, color: C.text }}>Agra</div>
      <div style={{ position: "absolute", left: 44, bottom: 36, display: "flex", gap: 34, fontFamily: SANS, fontSize: 32, color: C.muted, alignItems: "center" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 12 }}><i style={{ width: 34, height: 10, borderRadius: 5, background: C.orange }} />Fog</span>
        <span style={{ display: "flex", alignItems: "center", gap: 12 }}><i style={{ width: 34, height: 10, borderRadius: 5, background: C.red }} />Dense fog</span>
      </div>
    </div>
  );
};

// ---------- Scene 6: title ----------
const TitleCard: React.FC<{ f: number }> = ({ f }) => {
  const k = f - S.s6;
  const o = interpolate(k, [2, 26], [0, 1], { ...clamp, easing: easeOut });
  const sc = interpolate(k, [2, 40], [0.94, 1], { ...clamp, easing: easeOut });
  const blur = interpolate(k, [2, 26], [14, 0], clamp);
  const bar = interpolate(k, [18, 44], [0, 1], { ...clamp, easing: easeOut });
  const t1 = fadeIO(k, 34, 50, 999, 1000);
  const t2 = fadeIO(k, 44, 60, 999, 1000);
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 460, top: 160, width: 1000, height: 420, borderRadius: "50%", background: "radial-gradient(ellipse, rgba(255,87,29,0.22) 0%, rgba(0,0,0,0) 68%)", opacity: o }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 170, opacity: o, transform: `scale(${sc})`, filter: `blur(${blur}px)` }}>
        <Title />
      </div>
      <div style={{ position: "absolute", left: 960 - 130 * bar, top: 560, width: 260 * bar, height: 8, borderRadius: 4, background: C.grad, boxShadow: "0 0 24px rgba(255,87,29,0.7)" }} />
      <div style={{ position: "absolute", left: SAFE, right: SAFE, top: 630, textAlign: "center", fontFamily: SANS, fontSize: 44, lineHeight: 1.45 }}>
        <div style={{ opacity: t1, color: C.muted, transform: `translateY(${(1 - t1) * 16}px)` }}>IMD tells you where fog is likely.</div>
        <div style={{ opacity: t2, color: C.text, fontWeight: 600, transform: `translateY(${(1 - t2) * 16}px)` }}>
          Kohra Alert tells you, on your road, <span style={{ color: C.orange }}>when to leave.</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Intro: React.FC = () => {
  const f = useCurrentFrame();
  const density = kf(f, [0, 110, 130, 226, 270, 420, 440, 630, 780, 800], [0.22, 0.28, 0.32, 0.96, 0.9, 0.75, 0.55, 0.55, 0.45, 0.28]);
  const part = kf(f, [S.s5, S.s5 + 44, S.s6 - 14, S.s6 + 16], [0, 1, 1, 0]);
  const horizon = kf(f, [S.s4 - 10, S.s4 + 10], [540, 600]);
  const shake = f >= BRAKE && f < BRAKE + 12 ? Math.sin((f - BRAKE) * 2.6) * (12 - (f - BRAKE)) * 0.9 : 0;
  const roadO = interpolate(f, [S.s4 - 14, S.s4 + 6], [1, 0], clamp);
  const dim = kf(f, [S.s3 - 4, S.s3 + 16, S.s4 - 14, S.s4 + 6], [0, 0.62, 0.62, 0]);
  const sideO = fadeIO(f, S.s4 - 6, S.s4 + 16, S.s5 + 4, S.s5 + 30);
  const vanX = interpolate(f, [S.s4, S.s4 + 80], [-760, 230], { ...clamp, easing: easeOut }) + interpolate(f, [S.s4 + 80, S.s5], [0, 70], clamp);

  return (
    <AbsoluteFill style={{ background: C.bgDeep, overflow: "hidden" }}>
      <AbsoluteFill style={{ transform: `translate(${shake}px, ${shake * 0.4}px)` }}>
        {/* Scenes 1-3: driver's view */}
        {f < S.s4 + 8 && (
          <AbsoluteFill style={{ opacity: roadO }}>
            <Road speed={0.045} dashFade={kf(f, [120, 226], [0, 1])} opacity={1} />
            <FarHeadlights f={f} />
          </AbsoluteFill>
        )}
        {/* Scene 4: side view with the van */}
        {sideO > 0 && (
          <AbsoluteFill style={{ opacity: sideO }}>
            <SideRoad f={f} />
            <div style={{ position: "absolute", left: vanX, top: 500 }}>
              <Van f={f} />
            </div>
          </AbsoluteFill>
        )}
        {/* Scene 5 backdrop revealed when the fog parts */}
        {f >= S.s5 - 4 && (
          <AbsoluteFill style={{ opacity: interpolate(f, [S.s5, S.s5 + 30], [0, 1], clamp), background: "radial-gradient(ellipse at 50% 55%, #23140f 0%, #0f0f16 60%)" }} />
        )}
        <Fog density={density} part={part} horizon={horizon} />
        <AbsoluteFill style={{ background: "#07070b", opacity: dim }} />
        <Truck f={f} />
      </AbsoluteFill>
      <Vignette />

      {/* Text and UI above the fog */}
      {f < S.s2 + 10 && <Typed f={f} />}
      {f >= S.s2 - 4 && f < S.s3 + 10 && <Meter f={f} />}
      {f >= S.s3 - 4 && f < S.s4 + 8 && <Counter f={f} />}
      {f >= S.s4 && f < S.s5 + 12 && (
        <>
          <ForecastCard f={f} at={wordFrame("s4", "he") - 4} />
          <Question f={f} at={wordFrame("s4", "when") - 2} x={1000} y={250} text="When should I leave?" />
          <Question f={f} at={wordFrame("s4", "how") - 2} x={1090} y={380} text="How fast can I go?" />
        </>
      )}
      {f >= S.s5 && f < S.s6 + 10 && (
        <>
          <Phone f={f} />
          <RouteMap f={f} />
        </>
      )}
      {f >= S.s6 - 2 && <TitleCard f={f} />}

      <Captions video="intro" />
    </AbsoluteFill>
  );
};

export { DEVA };
