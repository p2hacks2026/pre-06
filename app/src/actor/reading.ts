import type { Reading } from "../character";
import { clamp } from "../stage";
import { smooth } from "./curves";

// 片手に紙を持って読む（依頼文の第1 PR の場面、A2・A4・A5・B2・B16）の時間割。
// いつ・どこを読むかだけを決め、持ち方（骨）はキャラの体に任せる。
// 押す用事が来ても紙は手に残り、用事が終わる・消えると、読んでいた行へ目を戻す。時間は秒

/** ポケットから出して開くまで・折ってしまうまで・すぐ引っこめるとき（つかまれたなど） */
const OPEN = 1.1;
const CLOSE = 0.9;
const CLOSE_FAST = 0.28;
/** つかまれたときに紙をしまう秒。腕が上がりながら紙をはなすので、急に引っこめず、ゆっくり */
export const CLOSE_GRAB = 0.42;
/** 反対の手へ持ち替える長さ */
const PASS = 0.75;
/** 1 行を読む長さ */
const LINE = 2.6;
/** 紙の行の数。最後の行まで読んだら、その行を読み返す */
const LINES = 5;
/** 押す相手が消えたとき、その場所に目が残る長さ（伸ばす直前に気づいたときは短く） */
const LOOK_BACK = 0.45;
const LOOK_BACK_SHORT = 0.15;
/** 目を紙から離す・紙へ戻す速さ（1 秒あたり） */
const EYES_OFF = 7;
const EYES_ON = 3.2;
/** 戻った目が、読んでいた行を探す長さ */
const SEARCH = 0.7;

/**
 * 押す用事の様子。no：ない、out：押しに行っている・押している、early：伸ばす直前に相手が消えた、gone：伸ばした後に相手が消えた
 */
export type Errand = "no" | "out" | "early" | "gone";

export class ReadingClock {
  private t = 0;
  /** 紙を出している度合い（0〜1） */
  private k = 0;
  private state: "off" | "on" | "closing" = "off";
  private closeTime = CLOSE;
  private line = 0;
  private lineT = 0;
  private eyes = 0;
  private hand: 1 | -1 = -1;
  private pass = 1;
  private goneFor = 0;
  private search = 0;
  private away = false;
  private lost = false;
  private title = "";
  private end = Infinity;

  get active(): boolean {
    return this.state !== "off";
  }

  /** 紙を持っている手（1 = 体の左手、-1 = 右手） */
  get holding(): 1 | -1 {
    return this.hand;
  }

  /** 読みかけの行（0 = いちばん上） */
  get lineIndex(): number {
    return this.line;
  }

  /** 読み始める。seconds 秒読んだらしまう（省くと、しまうまで読む）。下のほうの行から読む */
  open(title: string, hand: 1 | -1, seconds = Infinity) {
    if (this.state === "on") return;
    this.title = title;
    if (this.state === "off") {
      this.hand = hand;
      this.k = 0;
      this.eyes = 0;
      this.pass = 1;
    }
    this.state = "on";
    this.t = 0;
    this.line = 3;
    this.lineT = 0;
    this.lost = this.away = false;
    this.search = 0;
    this.end = seconds;
  }

  /** いまから seconds 秒たったら、しまう */
  until(seconds: number) {
    this.end = this.t + seconds;
  }

  /** 紙をしまう。fast なら、すぐ引っこめる（つかまれた・両手を使う動きが来た） */
  close(fast = false, seconds = fast ? CLOSE_FAST : CLOSE) {
    if (this.state === "off") return;
    if (this.state === "on" || fast) this.closeTime = seconds;
    this.state = "closing";
  }

  /** 持っていた紙がなくなった（依頼文テスト08）。目は紙のあった場所に残さず、手を下ろす */
  lose() {
    if (this.state === "off") return;
    this.lost = true;
    this.eyes = 0;
    this.close(true);
  }

  /** 紙を hand の手に持ち替える。すでにその手なら何もしない */
  passTo(hand: 1 | -1) {
    if (this.state !== "on" || hand === this.hand) return;
    // 持ち替えの途中で戻すときは、進んだ分から戻す
    this.pass = 1 - this.pass;
    this.hand = hand;
  }

  update(dt: number, errand: Errand): Reading | null {
    if (this.state === "off") return null;
    this.t += dt;
    if (this.state === "on") {
      this.k = Math.min(1, this.k + dt / OPEN);
      if (errand === "no" && this.t > this.end) this.close();
    } else {
      this.k -= dt / this.closeTime;
      if (this.k <= 0) {
        this.state = "off";
        this.k = 0;
        return null;
      }
    }
    this.pass = Math.min(1, this.pass + dt / PASS);

    // 目：用事のあいだは紙を離れる。相手が消えたら、その場所に一度だけ残ってから、紙へ戻る
    this.goneFor = errand === "gone" || errand === "early" ? this.goneFor + dt : 0;
    const lookingBack = this.goneFor > 0 && this.goneFor < (errand === "early" ? LOOK_BACK_SHORT : LOOK_BACK);
    const busy = errand === "out" || lookingBack;
    const onPage = this.state === "on" && this.k > 0.85 && !busy && !this.lost;
    const before = this.eyes;
    this.eyes = clamp(this.eyes + dt * (onPage ? EYES_ON : -EYES_OFF), 0, 1);
    if (busy) this.away = true;
    if (this.away && onPage && before < 0.5 && this.eyes >= 0.5) {
      this.away = false;
      this.search = SEARCH;
    }
    // 読み進める。用事のあいだと、行を探しているあいだは進まない
    let seek = 0;
    if (this.search > 0) {
      this.search = Math.max(0, this.search - dt);
      // 読んでいた行の少し上へ行き、行きすぎてから、行に落ち着く
      const u = 1 - this.search / SEARCH;
      seek = Math.sin(u * Math.PI * 1.5) * -0.22 * (1 - u);
    } else if (this.eyes > 0.95) {
      this.lineT += dt;
      if (this.lineT >= LINE) {
        this.lineT = 0;
        this.line = Math.min(LINES - 1, this.line + 1);
      }
    }
    const u = this.lineT / LINE;
    // 左から右へ読み、行の終わりですっと戻る
    const sweep = u < 0.88 ? -1 + (2 * u) / 0.88 : 1 - 2 * smooth((u - 0.88) / 0.12);
    return {
      k: smooth(this.k),
      fold: this.lost ? 0 : 1 - smooth((this.k - 0.45) / 0.45),
      show: this.lost ? 0 : 1,
      eyes: smooth(this.eyes),
      line: clamp((this.line + 0.5) / LINES + seek, 0, 1),
      sweep: this.search > 0 ? 0 : sweep,
      hand: this.hand,
      pass: this.pass,
      title: this.title,
    };
  }
}
