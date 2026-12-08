import type { Actor } from "./actor";
import type { FrameRect } from "./backend";
import { PX_PER_METER } from "./stage";

/** 上に立つのに要る幅（メートル）。足が収まらない細いものには上らない */
const FOOT_ROOM = 0.32;

/**
 * 枠のあるもの（frames）から、いまの場所から近くて上れるものを選び、上に立つ場所（x と足もとの高さ）を返す。
 * 上れる高さ（actor.climbStyle）で、頭が画面の上に出ず、足が収まる幅のものだけ。なければ null
 */
export function pickClimbTarget(
  nemu: Actor,
  frames: FrameRect[],
  width: number,
): { x: number; top: number; span: { left: number; right: number } } | null {
  const room = FOOT_ROOM * PX_PER_METER;
  const head = nemu.groundY - nemu.topY;
  let best: { x: number; top: number; span: { left: number; right: number }; score: number } | null = null;
  for (const f of frames) {
    if (f.right - f.left < room || f.top - head < 0 || f.right < 0 || f.left > width) continue;
    // 上に立つ場所：いまの場所にいちばん近い、枠の上のところ
    const x = Math.min(Math.max(nemu.x, f.left + room / 2), f.right - room / 2);
    // いまよじ上っている枠の外なら、床に下りてから上る（actor.climbTo）ので、床から上れる高さかを見る
    const from = nemu.onSameSurface(x) ? nemu.groundY : nemu.floorY;
    if (f.top >= from - 1) continue;
    const style = nemu.climbStyle(f.top, from);
    if (style === null || style === "too-high") continue;
    // 下りてから上るものは、少し遠いものとして比べる
    const score = Math.abs(x - nemu.x) + (from === nemu.groundY ? 0 : width / 4);
    if (!best || score < best.score) best = { x, top: f.top, span: { left: f.left, right: f.right }, score };
  }
  return best && { x: best.x, top: best.top, span: best.span };
}
