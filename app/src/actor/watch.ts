import { clamp } from "../stage";

// 近くのマウスカーソルを見る（#274）。いつ・どれだけ見るかを決める（見せ方はキャラの体）。
// 目が先に動き、頭があとからついていく。カーソルが止まったままだと、だんだん興味をなくして正面に戻る。
// 距離は、体の真ん中から測った、体の高さの何倍か。時間は秒

/** この距離まで近づいたら、見始める */
const NEAR_IN = 1.15;
/** 見ているあいだは、この距離まで離れても見続ける（境目で見たり見なかったりしないように、見始めより遠くする） */
const NEAR_OUT = 1.45;
/** カーソルがこれより動いたら、動いたとみなす（CSS ピクセル） */
const MOVED = 1;
/** カーソルが止まってから、頭を正面のほうへ戻し始めるまで（目はまだカーソルを見ている） */
const BORED_HEAD = 5;
/** 頭を戻したあとも、少しだけカーソルのほうへ残す度合い */
const SIDE_GLANCE = 0.3;
/** カーソルが止まってから、目も正面に戻すまで */
const BORED_EYES = 12;
/** 目・頭を向ける速さと戻す速さ（大きいほど速い）。目は頭より速い */
const EYES_IN = 16;
const EYES_OUT = 6;
const HEAD_IN = 5.5;
const HEAD_OUT = 3.5;
/** 見る場所が、カーソルについていく速さ。カーソルを速く動かしても、頭がかくつかないように少し遅らせる */
const FOLLOW = 11;

/** 見る場所と、頭・目をそちらへ向ける度合い（0〜1） */
export interface Watch {
  x: number;
  y: number;
  weight: number;
  eyes: number;
}

/** 近くのカーソルを見る度合いの進み方 */
export class CursorWatch {
  private at: { x: number; y: number } | null = null;
  private last: { x: number; y: number } | null = null;
  private near = false;
  private still = 0;
  private head = 0;
  private eyes = 0;

  /** 近くで動いているカーソルに気を取られているか（このあいだは、きょろきょろしない） */
  get attending(): boolean {
    return this.near && this.still < BORED_HEAD;
  }

  /**
   * 1コマ進める。cursor はカーソルの位置（ウィンドウの外なら null）、center は体の真ん中、height は体の高さ（どれも CSS ピクセル）。
   * allowed は、いま見てよいか（ほかの動きをしているあいだは見ない）。見ていなければ null を返す
   */
  update(
    dt: number,
    cursor: { x: number; y: number } | null,
    center: { x: number; y: number },
    height: number,
    allowed: boolean,
  ): Watch | null {
    if (cursor) {
      const distance = Math.hypot(cursor.x - center.x, cursor.y - center.y) / height;
      this.near = distance < (this.near ? NEAR_OUT : NEAR_IN);
      const moved = this.last ? Math.hypot(cursor.x - this.last.x, cursor.y - this.last.y) : 0;
      this.still = moved > MOVED ? 0 : this.still + dt;
      this.last = { x: cursor.x, y: cursor.y };
    } else {
      this.near = false;
      this.last = null;
    }
    const looking = this.near && allowed && cursor !== null;
    const wantEyes = looking && this.still < BORED_EYES ? 1 : 0;
    const wantHead = !looking || this.still >= BORED_EYES ? 0 : this.still < BORED_HEAD ? 1 : SIDE_GLANCE;
    this.eyes += (wantEyes - this.eyes) * clamp(dt * (wantEyes > this.eyes ? EYES_IN : EYES_OUT), 0, 1);
    this.head += (wantHead - this.head) * clamp(dt * (wantHead > this.head ? HEAD_IN : HEAD_OUT), 0, 1);
    if (looking && cursor) {
      // 見始めは、いまのカーソルの場所から。見ているあいだは、少し遅れてついていく
      if (!this.at) this.at = { x: cursor.x, y: cursor.y };
      const k = clamp(dt * FOLLOW, 0, 1);
      this.at.x += (cursor.x - this.at.x) * k;
      this.at.y += (cursor.y - this.at.y) * k;
    }
    if (!this.at) return null;
    if (!looking && this.head < 0.004 && this.eyes < 0.004) {
      this.at = null;
      this.head = 0;
      this.eyes = 0;
      return null;
    }
    return { x: this.at.x, y: this.at.y, weight: this.head, eyes: this.eyes };
  }
}
