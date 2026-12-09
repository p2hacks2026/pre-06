import * as THREE from "three";
import type { Low } from "../character";
import { clamp } from "../stage";
import { DROP_HOP, DROP_SPEED, GRAVITY } from "./timing";

// 低いところを押す動きの段取りの型と、動きの曲線などの小さな道具（actor.ts とその下の actor/ のファイルで使う）。

/**
 * 低いところを押す動きの進み。steps を順に進める（時間が null の段は、release が来るまで）。
 * kind は、いま見せている動き（腹ばいで届かなければ、途中で edge から drop に替わる）
 */
export interface LowPress {
  kind: Low["kind"];
  side: 1 | -1;
  steps: [LowStep, number | null][];
  /** いまの段と、その段に入ってからの時間（秒） */
  at: number;
  t: number;
  /** 腹ばいで、届くまでにのりだす度合い（0〜1） */
  lean: number;
  /** とびおりるとき：跳ぶ前の足もと（CSS ピクセル）と着地する場所、落ちる高さ（メートル）、宙にいる時間（秒）、床からの高さの移り変わり */
  /** とびおりるときに決める。toX は押した場所の横、pass はそこを通りすぎるまでの時間（秒） */
  fall?: { fromX: number; toX: number; pass: number; height: number; air: number; lift: (t: number) => number };
}
export type LowStep =
  | "down"
  | "poke"
  | "hold"
  | "back"
  | "up"
  | "kneel"
  | "flop"
  | "dropLower"
  | "dropSettle"
  | "dropTap"
  | "dropTapBack"
  | "reach"
  | "wave"
  | "lean"
  | "strain"
  | "unreach"
  | "getup"
  | "ready"
  | "air"
  | "land";

/**
 * height（メートル）の高さからとびおりるときの、床からの高さの移り変わり（lift。t は跳んでからの秒）と、着地するまでの時間（air）。
 * 小さく跳び上がってから、重力で落ちる。落ちる速さは、空気を受けて DROP_SPEED に近づく
 */
export function fallCurve(height: number): { air: number; lift: (t: number) => number } {
  const step = 1 / 240;
  const drag = GRAVITY / (DROP_SPEED * DROP_SPEED);
  const samples = [height];
  let h = height;
  let v = Math.sqrt(2 * GRAVITY * DROP_HOP); // 上向きがプラス
  while (h > 0 && samples.length < 240 * 20) {
    v += (-GRAVITY + (v < 0 ? drag * v * v : 0)) * step;
    h += v * step;
    samples.push(Math.max(0, h));
  }
  const air = (samples.length - 1) * step;
  return {
    air,
    lift: (t) => {
      const i = clamp(t / step, 0, samples.length - 1);
      const n = Math.floor(i);
      const a = samples[n]!;
      return a + ((samples[Math.min(n + 1, samples.length - 1)]! - a) * (i - n));
    },
  };
}

/** 0〜1 を、動き始めと止まる前がゆっくりになるように曲げる */
export function smooth(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** クリックに向かって最初は二次曲線で加速し、後半は対称に減速する。 */
export function easeClick(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) ** 2;
}

/** 体のメッシュがみな影を落とすようにする（影をつけていないあいだは、何もしない） */
export function castShadow(object: THREE.Object3D) {
  object.traverse((o) => {
    o.castShadow = true;
  });
}
