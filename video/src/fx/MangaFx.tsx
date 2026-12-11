import { useLayoutEffect, useRef } from "react";
import { Effects, type EffectKind } from "../../../app/src/effects";
import { seeded, type Head } from "../nemu/bake";
import { HEIGHT, WIDTH, toScreen, type Cam } from "../nemu/camera";

/** アプリの漫符（effects.ts）を、at コマ目に出したものとして、frame コマ目の姿で頭の上に描く */
export const MangaFx: React.FC<{ frame: number; head: Head; cam: Cam; fx: { kind: EffectKind; at: number }[]; fps: number }> = ({ frame, head, cam, fx, fps }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const g = canvas.current!.getContext("2d")!;
    g.clearRect(0, 0, WIDTH, HEIGHT);
    const p = toScreen(cam, head.x, head.crown + head.r * 0.35);
    fx.forEach(({ kind, at }, i) => {
      if (frame < at) return;
      const one = new Effects();
      const random = Math.random;
      Math.random = seeded(100 + i); // コマごとに形が変わらないように、乱数をそろえる
      one.play(kind);
      Math.random = random;
      one.update((frame - at) / fps);
      one.draw(g, p.x, p.y, head.r * 0.85 * p.k);
    });
  });
  return <canvas ref={canvas} width={WIDTH} height={HEIGHT} style={{ position: "absolute", inset: 0 }} />;
};
