import React from "react";
import { AbsoluteFill, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame } from "remotion";
import T from "./timeline.json";
import { Fog } from "./Fog";
import { Intro } from "./Intro";
import { Outro } from "./Outro";
import { Arch, How, Problem, Results } from "./Sections";
import { clamp } from "./parts";
import { C, MONO, SAFE, SANS, easeOut } from "./theme";

const FPS = 30;
const fr = (s: number) => Math.round(s * FPS);
const sec = Object.fromEntries(T.sections.map((s) => [s.name, s]));
const rel = (name: string, abs: number | null) => fr((abs ?? 0) - sec[name].start);

type Cue = { start: number; end: number; text: string; kind: string; builtIn?: boolean };

// ---------- captions (narration, the driver's questions, the app's answers) ----------
const MicIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={34} height={34} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round">
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
const SpeakerIcon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={34} height={34} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
  </svg>
);

const CaptionBox: React.FC<{ cue: Cue; t: number; align?: "center" | "left" }> = ({ cue, t, align = "center" }) => {
  const o = Math.min(interpolate(t, [cue.start, cue.start + 0.12], [0, 1], clamp), interpolate(t, [cue.end - 0.12, cue.end], [1, 0], clamp));
  const you = cue.kind === "you", app = cue.kind === "app";
  return (
    <div style={{ opacity: o, display: "inline-flex", alignItems: "center", gap: 16, textAlign: align, fontFamily: SANS, fontWeight: 500, fontSize: 40, lineHeight: 1.3, color: "#fff",
      padding: "12px 28px", borderRadius: 16, background: app ? "rgba(26,22,20,0.86)" : you ? "rgba(244,132,52,0.16)" : "rgba(7,7,11,0.55)",
      border: app ? "1px solid rgba(244,132,52,0.55)" : you ? "1px solid rgba(244,132,52,0.8)" : "1px solid transparent",
      textShadow: "0 2px 10px rgba(0,0,0,0.85)" }}>
      {you && <MicIcon color={C.orange} />}
      {app && <SpeakerIcon color={C.orange} />}
      <span>
        {app && <span style={{ color: C.orange, fontWeight: 600 }}>App: </span>}
        {you && <span style={{ color: C.orange, fontWeight: 600 }}>Ravi: </span>}
        {cue.text}
      </span>
    </div>
  );
};

const FullCaptions: React.FC = () => {
  const t = useCurrentFrame() / FPS;
  const dA = sec.demo.start, dB = dA + sec.demo.dur;
  const cue = (T.cues as Cue[]).find((c) => !c.builtIn && t >= c.start && t < c.end && !(t >= dA && t < dB));
  if (!cue) return null;
  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: SAFE, pointerEvents: "none" }}>
      <div style={{ maxWidth: 1920 - SAFE * 2 - 160, textAlign: "center" }}><CaptionBox cue={cue} t={t} /></div>
    </AbsoluteFill>
  );
};

// ---------- the demo: phone recording + callouts ----------
const STEPS = ["Plan", "Co-pilot", "Ride", "Ask", "SOS", "Family"];
const stepOf = (name: string) =>
  ({ plan: 0, ask1: 1, ride: 2, air: 2, fast: 2, fog: 2, ask2: 3, ask3: 3, sos: 4, email: 5, live: 5 } as Record<string, number>)[name] ?? 0;

const Demo: React.FC = () => {
  const f = useCurrentFrame();
  const t = f / FPS;
  const seg = T.segs.find((s) => t >= s.start && t < s.start + s.dur) ?? T.segs[T.segs.length - 1];
  const k = t - seg.start;
  const step = stepOf(seg.name);
  const segIn = interpolate(k, [0, 0.45], [0, 1], { ...clamp, easing: easeOut });
  const H = 950, W = Math.round((H * 864) / 1794);
  const enter = interpolate(f, [0, 24], [0, 1], { ...clamp, easing: easeOut });
  const absT = sec.demo.start + t;
  const cue = (T.cues as Cue[]).find((c) => absT >= c.start && absT < c.end);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 30% 50%, #1d1512 0%, #0f0f16 50%, #07070b 100%)" }} />
      <Fog density={0.08} horizon={760} particles={false} />
      {/* phone */}
      <div style={{ position: "absolute", left: 250, top: (1080 - H) / 2 - 13, opacity: enter, transform: `translateX(${(1 - enter) * -60}px)` }}>
        <div style={{ padding: 13, borderRadius: 64, background: "linear-gradient(160deg,#2c2d39,#15151d)", boxShadow: "0 50px 110px rgba(0,0,0,0.65), 0 0 0 2px rgba(255,255,255,0.08), 0 0 90px rgba(244,132,52,0.16)" }}>
          <div style={{ width: W, height: H, borderRadius: 52, overflow: "hidden", background: "#000", position: "relative" }}>
            <OffthreadVideo src={staticFile("clips/demo.mp4")} muted style={{ width: W, height: H }} />
          </div>
        </div>
        {seg.speed > 1.01 && (
          <div style={{ position: "absolute", top: 34, right: -22, fontFamily: MONO, fontWeight: 500, fontSize: 32, color: "#111", background: C.orange, borderRadius: 12, padding: "4px 14px" }}>
            {seg.speed}×
          </div>
        )}
      </div>
      {/* right panel */}
      <div style={{ position: "absolute", left: 840, right: SAFE, top: 120 }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {STEPS.map((s, i) => (
            <div key={s} style={{ fontFamily: SANS, fontWeight: 600, fontSize: 32, padding: "8px 20px", borderRadius: 999,
              color: i === step ? "#111" : i < step ? C.text : "rgba(245,245,249,0.45)",
              background: i === step ? C.orange : "rgba(245,245,249,0.06)", border: `1px solid ${i === step ? C.orange : "rgba(245,245,249,0.12)"}` }}>{s}</div>
          ))}
        </div>
        <div key={seg.name} style={{ marginTop: 70, opacity: segIn, transform: `translateY(${(1 - segIn) * 22}px)` }}>
          <div style={{ fontFamily: MONO, fontWeight: 500, fontSize: 34, color: C.orange, letterSpacing: "0.1em", textTransform: "uppercase" }}>{seg.label}</div>
          <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 68, color: C.text, lineHeight: 1.12, marginTop: 14 }}>{seg.sub}</div>
        </div>
      </div>
      {/* demo captions sit under the panel, clear of the phone */}
      {cue && (
        <div style={{ position: "absolute", left: 840, right: SAFE, bottom: SAFE + 20 }}>
          <CaptionBox cue={cue} t={absT} align="left" />
        </div>
      )}
    </AbsoluteFill>
  );
};

const Fade: React.FC<{ dur: number; children: React.ReactNode; inF?: number; outF?: number }> = ({ dur, children, inF = 10, outF = 10 }) => {
  const f = useCurrentFrame();
  const o = Math.min(inF > 0 ? interpolate(f, [0, inF], [0, 1], clamp) : 1, interpolate(f, [dur - outF, dur], [1, 0], clamp));
  return <AbsoluteFill style={{ opacity: o }}>{children}</AbsoluteFill>;
};

export const FULL_FRAMES = fr(T.total);

export const Full: React.FC = () => {
  const S = (name: string) => ({ from: fr(sec[name].start), durationInFrames: fr(sec[name].dur) });
  const m = T.marks;
  return (
    <AbsoluteFill style={{ background: C.bgDeep }}>
      <Sequence {...S("intro")}><Fade dur={fr(30)} inF={0} outF={8}><Intro /></Fade></Sequence>
      <Sequence {...S("problem")}>
        <Fade dur={fr(sec.problem.dur)}>
          <Problem q={m.problem.q.map((x) => rel("problem", x) - 4)} gap={rel("problem", m.problem.gap) - 6} dur={fr(sec.problem.dur)} />
        </Fade>
      </Sequence>
      <Sequence {...S("how")}>
        <Fade dur={fr(sec.how.dur)}>
          <How marks={{ h2: rel("how", m.how.h2), h3: rel("how", m.how.h3), h4: rel("how", m.how.h4) }} />
        </Fade>
      </Sequence>
      <Sequence {...S("demo")}><Fade dur={fr(sec.demo.dur)}><Demo /></Fade></Sequence>
      <Sequence {...S("arch")}>
        <Fade dur={fr(sec.arch.dur)}>
          <Arch light={Object.fromEntries(Object.entries(m.arch).map(([k, v]) => [k, rel("arch", v as number) - 3]))} />
        </Fade>
      </Sequence>
      <Sequence {...S("results")}><Fade dur={fr(sec.results.dur)}><Results live={rel("results", (m as any).results.live)} /></Fade></Sequence>
      <Sequence {...S("outro")}><Fade dur={fr(10)} outF={1}><Outro /></Fade></Sequence>
      <FullCaptions />
    </AbsoluteFill>
  );
};
