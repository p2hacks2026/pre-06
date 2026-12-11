import type { Head } from "../nemu/bake";
import type { Cam } from "../nemu/camera";
import { STAGE } from "../nemu/bake";

/** カメラの段取り：t 秒に、この写し方になる（あいだはなめらかにつなぐ）。cx が "head" ならネムの頭を追う。
 * cy が "top" なら、画面の上の端がちょうど写る高さ */
export type CamKey = { t: number; zoom: number; cx: number | "head"; cy: number | "top"; dx?: number };

const smooth = (v: number) => v * v * (3 - 2 * v);

export function camAt(keys: CamKey[], t: number, head: Head, move = 0.6): Cam {
  const resolve = (k: CamKey): Cam => ({
    zoom: k.zoom,
    cx: (k.cx === "head" ? head.x : k.cx) + (k.dx ?? 0),
    cy: k.cy === "top" ? STAGE.height / k.zoom / 2 : k.cy,
  });
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].t <= t) i++;
  const a = resolve(keys[i]);
  const next = keys[i + 1];
  if (!next) return a;
  // 次の段取りの move 秒前から動きはじめる
  const u = smooth(Math.min(1, Math.max(0, (t - (next.t - move)) / move)));
  if (u <= 0) return a;
  const b = resolve(next);
  return { zoom: a.zoom + (b.zoom - a.zoom) * u, cx: a.cx + (b.cx - a.cx) * u, cy: a.cy + (b.cy - a.cy) * u };
}
