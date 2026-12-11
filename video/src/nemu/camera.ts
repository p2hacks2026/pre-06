import { STAGE } from "./bake";

/** 写す範囲：舞台（CSS ピクセル）の (cx, cy) を中心に、zoom 倍で写す */
export type Cam = { cx: number; cy: number; zoom: number };
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const FULL: Cam = { cx: STAGE.width / 2, cy: STAGE.height / 2, zoom: 1 };

export function viewOf(cam: Cam) {
  const w = STAGE.width / cam.zoom;
  const h = STAGE.height / cam.zoom;
  return { left: cam.cx - w / 2, top: cam.cy - h / 2, w, h };
}

/** 舞台の (x, y) → 動画の (x, y) と、長さの倍率 */
export function toScreen(cam: Cam, x: number, y: number) {
  const v = viewOf(cam);
  const k = WIDTH / v.w;
  return { x: (x - v.left) * k, y: (y - v.top) * k, k };
}
