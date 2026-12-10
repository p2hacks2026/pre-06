// 押す途中で、押す相手が消えた・止められたときに、伸ばしかけた手を引く（依頼文 A1）。
// バックエンド（perform.rs の withdraw）が cancelPress を送り、体はそのときの姿勢から引く。
// 完成した押す姿勢を逆に再生するのではなく、止めた瞬間の腕の出具合のまま勢いを落として下ろす。
// 気づいた時点で、引き方を変える：
// - 出す前（腕がほとんど上がっていない）：すぐやめる。出していない腕を大きく引かない
// - 途中：今の高さから減速して下ろす
// - 届く直前：少し間を置いて（目と指がその場所に残る）、それから引く
// 時間は秒で決め、フレームの長さによらず順番が入れ替わらない。

export type CancelPlan = {
  /** 止めた瞬間の腕の出具合（0〜1）。引くあいだ、この形のまま小さくしていく */
  progress: number;
  /** 引き始めるまでの間（秒） */
  hold: number;
  /** 腕を下ろしきるまで（秒） */
  fade: number;
  /** 向きを正面へ戻すまで（秒。腕を下ろしたあと） */
  turnBack: number;
};

/** 届く直前とみなす出具合 */
export const NEAR_CONTACT = 0.8;
/** 出す前とみなす出具合 */
export const NOT_RAISED = 0.15;

export function cancelPlan(progress: number): CancelPlan {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  if (p < NOT_RAISED) return { progress: p, hold: 0, fade: 0.15, turnBack: 0.2 };
  if (p >= NEAR_CONTACT) return { progress: p, hold: 0.2, fade: 0.45, turnBack: 0.3 };
  return { progress: p, hold: 0, fade: 0.25 + 0.2 * p, turnBack: 0.3 };
}

export type CancelState = {
  /** 腕の出具合にかける割合（1 → 0） */
  arm: number;
  /** 向きにかける割合（1 → 0） */
  turn: number;
  /** 引き終わった */
  done: boolean;
};

const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** 止めてから elapsed 秒たったときの引き具合 */
export function cancelState(plan: CancelPlan, elapsed: number): CancelState {
  const e = Math.max(0, elapsed);
  if (e >= plan.hold + plan.fade + plan.turnBack) {
    return { arm: 0, turn: 0, done: true };
  }
  const armT = (e - plan.hold) / plan.fade;
  const turnT = (e - plan.hold - plan.fade) / plan.turnBack;
  return {
    arm: 1 - ease(armT),
    turn: 1 - ease(turnT),
    done: false,
  };
}
