import React, { useLayoutEffect, useMemo, useRef } from "react";
import { random, useCurrentFrame } from "remotion";

const W = 1920;
const H = 1080;

// Fractal value noise baked once into an alpha canvas, drawn scaled up (bilinear = soft fog).
function makeNoise(w: number, h: number, seed: string, cell: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const grid = (gw: number, gh: number, s: string) =>
    Array.from({ length: (gw + 1) * (gh + 1) }, (_, i) => random(`${s}-${i}`));
  const octaves = [1, 0.5, 0.25, 0.125];
  const layers = octaves.map((amp, o) => {
    const size = cell / Math.pow(2, o);
    const gw = Math.ceil(w / size) + 1;
    const gh = Math.ceil(h / size) + 1;
    return { amp, size, gw, g: grid(gw, gh, `${seed}-${o}`) };
  });
  const sm = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (const L of layers) {
        const fx = x / L.size, fy = y / L.size;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = sm(fx - ix), ty = sm(fy - iy);
        const r = L.gw + 1;
        const a = L.g[iy * r + ix], b = L.g[iy * r + ix + 1];
        const cc = L.g[(iy + 1) * r + ix], d = L.g[(iy + 1) * r + ix + 1];
        v += L.amp * ((a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty);
      }
      v /= 1.875;
      const alpha = Math.max(0, Math.min(1, (v - 0.32) * 1.9));
      const k = (y * w + x) * 4;
      img.data[k] = 172;
      img.data[k + 1] = 177;
      img.data[k + 2] = 196;
      img.data[k + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

type Props = {
  density: number; // 0..1
  part?: number; // 0..1, fog pulled apart from the centre
  horizon?: number; // y of the denser band
  particles?: boolean;
};

export const Fog: React.FC<Props> = ({ density, part = 0, horizon = 540, particles = true }) => {
  const frame = useCurrentFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  const tiles = useMemo(
    () => (typeof document === "undefined" ? null : [makeNoise(720, 270, "fogA", 70), makeNoise(720, 270, "fogB", 40)]),
    []
  );
  const dots = useMemo(
    () =>
      Array.from({ length: 90 }, (_, i) => ({
        x: random(`px${i}`) * W,
        y: random(`py${i}`) * H,
        r: 1.2 + random(`pr${i}`) * 3.2,
        a: 0.08 + random(`pa${i}`) * 0.22,
        vx: 0.4 + random(`pv${i}`) * 1.4,
        vy: (random(`pw${i}`) - 0.5) * 0.3,
        ph: random(`pp${i}`) * 6.28,
      })),
    []
  );

  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv || !tiles) return;
    const ctx = cv.getContext("2d")!;
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const t = frame / 30;
    const d = Math.max(0, Math.min(1, density));

    // uniform haze, heavier around the horizon
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(130,136,156,${0.02 + d * 0.08})`);
    g.addColorStop(Math.max(0.01, horizon / H - 0.12), `rgba(150,155,175,${0.05 + d * 0.24})`);
    g.addColorStop(horizon / H, `rgba(165,170,190,${0.08 + d * 0.4})`);
    g.addColorStop(Math.min(0.99, horizon / H + 0.2), `rgba(140,145,165,${0.03 + d * 0.2})`);
    g.addColorStop(1, `rgba(110,114,130,${0.01 + d * 0.08})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // two drifting noise layers (tile is 3x the screen width when drawn)
    const layer = (tile: HTMLCanvasElement, speed: number, alpha: number, yOff: number, scale: number) => {
      const tw = W * scale * 1.9; // wide enough that a 30 s drift never shows an edge
      const th = H * scale;
      const ox = -t * speed - 40;
      ctx.globalAlpha = alpha;
      ctx.drawImage(tile, ox, yOff - (th - H) / 2, tw, th);
      ctx.globalAlpha = 1;
    };
    layer(tiles[0], 18, 0.1 + d * 0.55, 0, 1.25);
    layer(tiles[1], 42, 0.06 + d * 0.45, 40 + Math.sin(t * 0.3) * 20, 1.1);

    // drifting moisture particles
    if (particles) {
      for (const p of dots) {
        const x = (((p.x + p.vx * frame) % (W + 40)) + W + 40) % (W + 40) - 20;
        const y = p.y + p.vy * frame + Math.sin(t * 0.8 + p.ph) * 8;
        const r = p.r * 3;
        const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
        rg.addColorStop(0, `rgba(230,232,240,${p.a * (0.6 + d * 0.4)})`);
        rg.addColorStop(1, "rgba(230,232,240,0)");
        ctx.fillStyle = rg;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }

    // parting: cut a widening soft gap from the centre outwards
    if (part > 0) {
      const half = part * (W * 0.62);
      const lg = ctx.createLinearGradient(W / 2 - half - 260, 0, W / 2 + half + 260, 0);
      const e = 260 / (2 * half + 520);
      lg.addColorStop(0, "rgba(0,0,0,0)");
      lg.addColorStop(e, `rgba(0,0,0,${Math.min(1, part * 1.2)})`);
      lg.addColorStop(1 - e, `rgba(0,0,0,${Math.min(1, part * 1.2)})`);
      lg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = lg;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "source-over";
    }
  }, [frame, density, part, horizon, particles, tiles, dots]);

  return <canvas ref={ref} width={W} height={H} style={{ position: "absolute", inset: 0, width: W, height: H }} />;
};
