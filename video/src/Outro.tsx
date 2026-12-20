import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Fog } from "./Fog";
import { Captions, Title, Vignette, clamp } from "./parts";
import { C, MONO, SANS, easeOut } from "./theme";

const rise = (f: number, at: number) => ({
  opacity: interpolate(f, [at, at + 16], [0, 1], { ...clamp, easing: easeOut }),
  transform: `translateY(${interpolate(f, [at, at + 20], [18, 0], { ...clamp, easing: easeOut })}px)`,
});

export const Outro: React.FC = () => {
  const f = useCurrentFrame();
  const o = interpolate(f, [0, 22], [0.25, 1], { ...clamp, easing: easeOut });
  const sc = interpolate(f, [0, 40], [0.95, 1], { ...clamp, easing: easeOut });
  const bar = interpolate(f, [14, 40], [0, 1], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 40%, #1c120f 0%, #0f0f16 55%, #07070b 100%)" }}>
      <Fog density={0.3} horizon={620} />
      <div style={{ position: "absolute", left: 460, top: 60, width: 1000, height: 420, borderRadius: "50%", background: "radial-gradient(ellipse, rgba(255,87,29,0.2) 0%, rgba(0,0,0,0) 68%)", opacity: o }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 110, opacity: o, transform: `scale(${sc})` }}>
        <Title scale={0.9} />
      </div>
      <div style={{ position: "absolute", left: 960 - 120 * bar, top: 460, width: 240 * bar, height: 8, borderRadius: 4, background: C.grad, boxShadow: "0 0 24px rgba(255,87,29,0.7)" }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 520, textAlign: "center" }}>
        <div style={{ ...rise(f, 34), fontFamily: MONO, fontWeight: 500, fontSize: 54, color: C.orange }}>kohra-alert.amplify.app</div>
        <div style={{ ...rise(f, 48), fontFamily: MONO, fontWeight: 500, fontSize: 44, color: C.text, marginTop: 22 }}>github.com/lakshuki63/kohra-alert</div>
        <div style={{ ...rise(f, 62), fontFamily: SANS, fontSize: 38, color: C.muted, marginTop: 34 }}>Built on AWS · WeMakeDevs Winter Hacks 2026</div>
      </div>
      <Vignette />
      <Captions video="outro" />
    </AbsoluteFill>
  );
};
