import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import voice from "./voice.json";
import { C, SANS, SAFE } from "./theme";

type Cue = { start: number; end: number; text: string };
type Line = { start: number; video: string; cues: Cue[] };

export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

// Burned-in captions, timed from Polly speech marks.
export const Captions: React.FC<{ video: "intro" | "outro" }> = ({ video }) => {
  const t = useCurrentFrame() / 30;
  const cues = (Object.values(voice) as Line[])
    .filter((l) => l.video === video)
    .flatMap((l) => l.cues.map((c) => ({ ...c, start: l.start + c.start, end: l.start + c.end })));
  const cue = cues.find((c) => t >= c.start && t < c.end);
  if (!cue) return null;
  const o = Math.min(
    interpolate(t, [cue.start, cue.start + 0.12], [0, 1], clamp),
    interpolate(t, [cue.end - 0.12, cue.end], [1, 0], clamp)
  );
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: SAFE, pointerEvents: "none" }}>
      <div
        style={{
          opacity: o,
          maxWidth: 1920 - SAFE * 2 - 200,
          textAlign: "center",
          fontFamily: SANS,
          fontWeight: 500,
          fontSize: 40,
          lineHeight: 1.3,
          color: "#ffffff",
          padding: "10px 26px",
          borderRadius: 14,
          background: "rgba(7,7,11,0.42)",
          textShadow: "0 2px 10px rgba(0,0,0,0.85), 0 0 2px rgba(0,0,0,0.9)",
        }}
      >
        {cue.text}
      </div>
    </AbsoluteFill>
  );
};

export const Vignette: React.FC = () => (
  <AbsoluteFill
    style={{ background: "radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 45%, rgba(0,0,0,0.6) 100%)", pointerEvents: "none" }}
  />
);

// Perspective road seen from the driver's seat. visible = 0..1 (fog hides the far end).
export const Road: React.FC<{ speed: number; dashFade: number; opacity: number }> = ({ speed, dashFade, opacity }) => {
  const frame = useCurrentFrame();
  const vx = 960, vy = 540;
  const dashes = [];
  const N = 14;
  // distance travelled: integrate a speed that may vary; here constant per call
  const travel = frame * speed;
  for (let i = 0; i < N; i++) {
    const z = ((i - travel) % N + N) % N + 0.6; // 0.6 .. N+0.6, smaller = closer
    const z2 = z + 0.45;
    const proj = (zz: number) => vy + 540 / zz; // y on screen
    const y1 = proj(z), y2 = proj(z2);
    if (y1 > 1100) continue;
    const w1 = 34 / z, w2 = 34 / z2;
    const near = Math.max(0, 1 - z / (N * (0.25 + 0.75 * (1 - dashFade))));
    dashes.push(
      <polygon
        key={i}
        points={`${vx - w1},${y1} ${vx + w1},${y1} ${vx + w2},${y2} ${vx - w2},${y2}`}
        fill={`rgba(236,232,220,${0.85 * near})`}
      />
    );
  }
  return (
    <svg width={1920} height={1080} style={{ position: "absolute", inset: 0, opacity }}>
      <defs>
        <linearGradient id="asphalt" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1a1a24" />
          <stop offset="1" stopColor="#0b0b10" />
        </linearGradient>
        <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="rgba(240,240,245,0)" />
          <stop offset="0.5" stopColor="rgba(240,240,245,0.18)" />
          <stop offset="1" stopColor="rgba(240,240,245,0.45)" />
        </linearGradient>
      </defs>
      <polygon points={`${vx - 6},${vy} ${vx + 6},${vy} 1760,1080 160,1080`} fill="url(#asphalt)" />
      <line x1={vx - 5} y1={vy} x2={210} y2={1080} stroke="url(#edge)" strokeWidth={6} />
      <line x1={vx + 5} y1={vy} x2={1710} y2={1080} stroke="url(#edge)" strokeWidth={6} />
      {dashes}
    </svg>
  );
};

// A soft round light (headlight, brake light) with bloom.
export const Glow: React.FC<{ x: number; y: number; r: number; color: string; o: number; core?: string }> = ({
  x, y, r, color, o, core = "#ffffff",
}) => (
  <div style={{ position: "absolute", left: x - r * 6, top: y - r * 6, width: r * 12, height: r * 12, opacity: o }}>
    <div
      style={{
        position: "absolute",
        inset: 0,
        borderRadius: "50%",
        background: `radial-gradient(circle, ${color} 0%, rgba(0,0,0,0) 62%)`,
        opacity: 0.55,
      }}
    />
    <div
      style={{
        position: "absolute",
        left: r * 5,
        top: r * 5,
        width: r * 2,
        height: r * 2,
        borderRadius: "50%",
        background: `radial-gradient(circle, ${core} 0%, ${color} 70%, rgba(0,0,0,0) 100%)`,
      }}
    />
  </div>
);

export const Title: React.FC<{ scale?: number }> = ({ scale = 1 }) => (
  <div style={{ textAlign: "center" }}>
    <div
      style={{
        fontFamily: SANS,
        fontWeight: 700,
        fontSize: 168 * scale,
        letterSpacing: "-0.02em",
        lineHeight: 1.05,
        background: C.grad,
        WebkitBackgroundClip: "text",
        backgroundClip: "text",
        color: "transparent",
        filter: "drop-shadow(0 0 28px rgba(255,100,40,0.55)) drop-shadow(0 0 80px rgba(244,132,52,0.35))",
        paddingBottom: 8,
      }}
    >
      Kohra Alert
    </div>
    <div
      style={{
        fontFamily: "'IBM Plex Sans Devanagari', sans-serif",
        fontWeight: 600,
        fontSize: 84 * scale,
        color: C.text,
        marginTop: 6 * scale,
        textShadow: "0 0 30px rgba(244,132,52,0.35)",
      }}
    >
      कोहरा अलर्ट
    </div>
  </div>
);
