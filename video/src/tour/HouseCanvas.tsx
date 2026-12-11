// 箱庭（アプリの家とチャットのウィンドウの家）を、アプリと同じ絵とデータ（public/house/）で描く。
// 昼の絵だけを使い、ネルカは台所で料理、ネムは机（ガチャ）にいる場面を、コマ送りの動きつきで描く
import { useLayoutEffect, useRef, useState } from "react";
import { continueRender, delayRender } from "remotion";
import houseJson from "../../../app/public/house/house.json";
import frontUrl from "../../../app/public/house/front-day.webp";
import houseUrl from "../../../app/public/house/house-day.webp";
import sceneUrl from "../../../app/public/house/scene-day.webp";
import { Effects, type EffectKind } from "../../../app/src/effects";
import { seeded } from "../nemu/bake";
import { HEIGHT, WIDTH } from "../nemu/camera";

type Rect = { x: number; y: number; w: number; h: number };
type Part = Rect & { ax: number; ay: number; baseY: number };
type Scene = Part & { frames: (Rect & { ax: number; ay: number })[] };
type HouseData = { size: [number, number]; res?: number; front: (Part & { id: string })[]; scenes: Record<string, Scene> };
type Assets = { data: HouseData; house: HTMLImageElement; front: HTMLImageElement; scene: HTMLImageElement };

/** 家の絵の (cx, cy) を真ん中に、scale 倍（家の絵 1px → 動画 scale px）で写す */
export type HouseCam = { cx: number; cy: number; scale: number };
/** 家の中の、いまいる場面（house.json の scenes の名前）と、足もとの y（家具との前後に使う） */
const PEOPLE = [
  { scene: "nelka-cook", y: 612, fps: 3 },
  { scene: "nemu-desk", y: 428, fps: 4 },
];
/** 頭の上（家の絵の px）。house.ts の headTop と同じく、描き込んだ絵の上の端から */
export const HOUSE_HEADS = { nelka: { x: 908, y: 466 + 14 }, nemu: { x: 398, y: 247 + 14 } } as const;

const load = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const i = new Image();
  i.onload = () => resolve(i);
  i.onerror = () => reject(new Error(src));
  i.src = src;
});
let assets: Promise<Assets> | null = null;
function loadAssets() {
  assets ??= (async () => {
    const [house, front, scene] = await Promise.all([load(houseUrl), load(frontUrl), load(sceneUrl)]);
    return { data: houseJson as unknown as HouseData, house, front, scene };
  })();
  return assets;
}

/** 座る・寝るところのコマ（house.ts の sceneFrame と同じ往復） */
function sceneFrame(name: string, n: number, fps: number, sec: number): number {
  if (n === 0) return 0;
  let seed = 0;
  for (const c of name) seed = (seed * 31 + c.charCodeAt(0)) % 997;
  const cycle = 2 * n;
  const i = Math.floor(sec * fps + seed) % cycle;
  return i <= n ? i : cycle - i;
}

export const HouseCanvas: React.FC<{ cam: HouseCam; sec: number; fx: { who: "nemu" | "nelka"; kind: EffectKind; at: number }[] }> = ({ cam, sec, fx }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [a, setA] = useState<Assets | null>(null);
  const [handle] = useState(() => delayRender("箱庭の絵を読みこみ中"));
  useLayoutEffect(() => {
    loadAssets().then((v) => { setA(v); continueRender(handle); });
  }, [handle]);
  useLayoutEffect(() => {
    if (!a) return;
    const g = canvas.current!.getContext("2d")!;
    const R = a.data.res ?? 1;
    const [W, H] = a.data.size;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, WIDTH, HEIGHT);
    g.setTransform(cam.scale, 0, 0, cam.scale, WIDTH / 2 - cam.cx * cam.scale, HEIGHT / 2 - cam.cy * cam.scale);
    g.imageSmoothingQuality = "high";
    g.drawImage(a.house, 0, 0, W, H);
    const items: { y: number; draw: () => void }[] = a.data.front.map((p) => ({
      y: p.baseY, draw: () => g.drawImage(a.front, p.ax * R, p.ay * R, p.w * R, p.h * R, p.x, p.y, p.w, p.h),
    }));
    for (const p of PEOPLE) {
      const sc = a.data.scenes[p.scene];
      const k = sceneFrame(p.scene, sc.frames.length, p.fps, sec);
      items.push({ y: Math.max(p.y, sc.baseY), draw: () => {
        g.drawImage(a.scene, sc.ax * R, sc.ay * R, sc.w * R, sc.h * R, sc.x, sc.y, sc.w, sc.h);
        const f = k > 0 ? sc.frames[k - 1] : null;
        if (f) g.drawImage(a.scene, f.ax * R, f.ay * R, f.w * R, f.h * R, f.x, f.y, f.w, f.h);
      } });
    }
    items.sort((p, q) => p.y - q.y);
    for (const it of items) it.draw();
    // 漫符（アプリの effects.ts）。家の絵の大きさで描く
    fx.forEach(({ who, kind, at }, i) => {
      if (sec < at) return;
      const one = new Effects();
      const random = Math.random;
      Math.random = seeded(300 + i);
      one.play(kind);
      Math.random = random;
      one.update(sec - at);
      const h = HOUSE_HEADS[who];
      one.draw(g, h.x, h.y, 24 * 1.5);
    });
  });
  return <canvas ref={canvas} width={WIDTH} height={HEIGHT} style={{ position: "absolute", inset: 0 }} />;
};
