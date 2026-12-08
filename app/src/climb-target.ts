import type { Actor } from "./actor";
import type { FrameRect } from "./backend";
import { PX_PER_METER } from "./stage";

/** 上に立つのに要る幅（メートル）。足が収まらない細いものには上らない */
const FOOT_ROOM = 0.32;

/**
 * 枠のあるもの（frames）から、いまの場所から近くて上れるものを選び、上に立つ場所（x と足もとの高さ）を返す。
 * 上れる高さ（actor.climbStyle）で、頭が画面の上に出ず、足が収まる幅のものだけ。なければ null
 */
export function pickClimbTarget(nemu: Actor, frames: FrameRect[], width: number): { x: number; top: number } | null {
  const room = FOOT_ROOM * PX_PER_METER;
  const head = nemu.groundY - nemu.topY;
  let best: { x: number; top: number; score: number } | null = null;
  for (const f of frames) {
    if (f.right - f.left < room || f.top - head < 0 || f.right < 0 || f.left > width) continue;
    const style = nemu.climbStyle(f.top);
    if (style === null || style === "too-high") continue;
    // 上に立つ場所：枠のまん中に近いところ。いまいる場所が枠の上にかかっていれば、そのまま上る
    const x = Math.min(Math.max(nemu.x, f.left + room / 2), f.right - room / 2);
    const score = Math.abs(x - nemu.x);
    if (!best || score < best.score) best = { x, top: f.top, score };
  }
  return best && { x: best.x, top: best.top };
}
