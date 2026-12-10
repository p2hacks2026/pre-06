// 低い柵をまたぐ（要望38・提案5）。時間割だけの純粋な計算（体に当てるのは humanoid.ts の poseOver）。
// 目で高さと着地先を見る → 支える脚に重心を残し、先の膝を上げて足先を越す → 向こうへ足を置いてから腰を移す →
// 後ろ足を高く抜く → 足をそろえ、目を目標へ戻す。長さはメートル（柵の場所が 0、進む向きがプラス）、時間は秒。
import { keys } from "./idle-pose";

export interface Over {
  t: number;
  /** 進む向き（1 = 画面の右） */
  dir: 1 | -1;
  /** 柵の高さ（メートル） */
  height: number;
  /** 高すぎて越えられない。目で高さを測り、ひざを上げかけてやめる */
  refuse: boolean;
}

/** 立ち始め・立ち終わりの、柵からの距離 */
export const OVER_STAND = 0.17;
export const OVER_TIME = 4.6;
export const OVER_REFUSE_TIME = 2.4;

/** またげる高さか（脚の長さに対して） */
export function canOver(height: number, leg: number): boolean {
  return height <= leg * 0.5;
}

export interface OverState {
  /** 体の真ん中 */
  body: number;
  lead: { x: number; up: number; pitch: number };
  trail: { x: number; up: number; pitch: number };
  /** 腰を落とす量（メートル） */
  sink: number;
  /** 進む向きへ体を向ける度合い */
  face: number;
  /** 目が足もと（1）か、向こうの目標（0）か */
  down: number;
  /** 手を広げてバランスをとる度合い */
  arms: number;
  /** 上体を前へ倒す角度 */
  lean: number;
}

export function overState(o: Over): OverState {
  const t = o.t;
  const S = OVER_STAND;
  const clear = o.height + 0.07;
  const hold = (frames: [number, number][]) => keys(t, frames);
  if (o.refuse) {
    const up = hold([[0.9, 0], [1.25, 0.09], [1.6, 0]]);
    return {
      body: -S,
      lead: { x: -S + up * 0.3, up, pitch: up * 2 },
      trail: { x: -S, up: 0, pitch: 0 },
      sink: 0,
      face: hold([[0, 0], [0.4, 1], [1.8, 1], [2.4, 0]]),
      down: hold([[0.3, 0], [0.6, 1], [1.7, 1], [2, 0]]),
      arms: up * 3,
      lean: hold([[0.3, 0], [0.7, 0.12], [1.6, 0.12], [2, 0]]),
    };
  }
  return {
    // 先の足が着くまでは腰を支える脚の上に残す。着いてから向こうへ移し、後ろ足を抜く
    body: hold([[0.9, -S], [1.15, -S - 0.02], [1.9, -S + 0.06], [2.6, S - 0.05], [3.5, S]]),
    lead: {
      x: hold([[1.1, -S], [1.4, -S + 0.07], [1.9, 0.13], [2.1, S - 0.02]]),
      up: hold([[1.1, 0], [1.5, clear], [1.75, clear], [2.1, 0]]),
      pitch: hold([[1.1, 0], [1.4, 0.5], [1.75, -0.15], [2.1, 0]]),
    },
    trail: {
      x: hold([[2.5, -S], [2.8, -S + 0.05], [3.25, 0.08], [3.5, S]]),
      up: hold([[2.35, 0], [2.9, clear + 0.02], [3.15, clear], [3.5, 0]]),
      pitch: hold([[2.3, 0], [2.8, 0.75], [3.2, 0.2], [3.5, 0]]),
    },
    sink: hold([[1.1, 0], [1.9, 0.035], [2.3, 0.045], [2.8, 0.01], [3.6, 0]]),
    face: hold([[0, 0], [0.45, 1], [3.7, 1], [4.5, 0]]),
    // 目標 → 足もと（またぐ瞬間）→ 後ろ足が抜けたら目標へ
    down: hold([[0.35, 0], [0.7, 1], [2, 1], [2.25, 0.5], [2.6, 1], [3.1, 1], [3.4, 0]]),
    arms: hold([[1, 0], [1.5, 1], [2.1, 0.5], [2.8, 1], [3.6, 0]]),
    lean: hold([[0.9, 0], [1.4, -0.04], [2.4, 0.16], [3.2, 0.08], [3.6, 0]]),
  };
}
