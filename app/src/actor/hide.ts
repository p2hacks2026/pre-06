import { coversOf, deskWindow, deskWindows, type DeskWindow } from "../desk";
import { PX_PER_METER } from "../stage";

// ウィンドウの後ろに隠れる（`hideBehind`）の段取り。近くのウィンドウの横の端まで床を歩き、その後ろへ入って見えなくなり、
// しばらくして端から半分だけ顔を出し、また出てくる。歩くのは ani_歩く（walkTo）のまま。
// 「後ろにいる」あいだは、そのウィンドウと、それより前にあるウィンドウの形で NEMU. の絵を切り抜く（main.ts → Stage.occlude）。
// ウィンドウは床（タスクバーの上の端）まで下りていて、NEMU. の背より上まであるものだけを使う（宙に浮いたウィンドウの後ろには立てない）。

/** 体の半分の幅（メートル）。この分だけ端から離れると、外にいる・後ろに入りきる */
const HALF_WIDTH = 0.28;
/** 後ろに入りきってから、顔を出すまで・顔を出してから出てくるまで（秒） */
const HIDDEN_FOR = 2.6;
const PEEK_FOR = 1.8;
/** ウィンドウの下の端が、床からこれより上にあると、すき間から足が見えるので使わない（CSS ピクセル） */
const FLOOR_GAP = 12;

/** 隠れる段取りに要る、体の側の動き */
export interface HideBody {
  readonly x: number;
  readonly groundY: number;
  readonly floorY: number;
  readonly height: number;
  walkTo(x: number, onArrive?: (interrupted: boolean) => void): void;
  moveTo(x: number, y: number, onDone?: (interrupted: boolean) => void): void;
}

/** 隠れに行くウィンドウと、入る側の端 */
export interface HideSpot {
  window: DeskWindow;
  /** 入る端の x（CSS ピクセル） */
  edge: number;
  /** ウィンドウの外の側（1 = 端の右が外、-1 = 左が外） */
  out: 1 | -1;
}

/**
 * x の近くで隠れられる場所。床まで下りていて、背より高く、体が入りきる幅があるウィンドウの、左右の端のうち近いもの。
 * 端の外側に立てる（画面の中で、ほかのウィンドウに隠れていない）ことも見る
 */
export function pickHideSpot(
  windows: readonly DeskWindow[],
  x: number,
  floorY: number,
  heightPx: number,
  stageWidth: number,
): HideSpot | null {
  const half = HALF_WIDTH * PX_PER_METER;
  let best: (HideSpot & { far: number }) | null = null;
  windows.forEach((w, i) => {
    if (w.taskbar) return;
    if (w.bottom < floorY - FLOOR_GAP || w.top > floorY - heightPx * 1.05) return;
    if (w.right - w.left < half * 4) return;
    for (const [edge, out] of [
      [w.left, -1],
      [w.right, 1],
    ] as const) {
      const stand = edge + out * half * 1.6;
      if (stand < half || stand > stageWidth - half) continue;
      // 外に立つところ・後ろに入ったところが、前にあるウィンドウに隠れるなら、そこは使わない（歩いて入るところも、のぞくところも見えない）。
      // 前のウィンドウが床まで届いていなくても、体の真ん中の高さをおおっていれば隠れる
      const waist = floorY - heightPx * 0.5;
      const hidden = edge - out * half * 1.8;
      const blocked = windows
        .slice(0, i)
        .some(
          (f) =>
            !f.taskbar &&
            f.top < waist &&
            f.bottom > waist &&
            ((stand >= f.left && stand <= f.right) || (edge >= f.left && edge <= f.right) || (hidden >= f.left && hidden <= f.right)),
        );
      if (blocked) continue;
      const far = Math.abs(stand - x);
      if (!best || far < best.far) best = { window: w, edge, out, far };
    }
  });
  if (!best) return null;
  const { window, edge, out } = best;
  return { window, edge, out };
}

type Phase = "approach" | "enter" | "hidden" | "peek" | "leave";

export class HideBehind {
  /** いま後ろにいるウィンドウ（絵を切り抜く）。いなければ null */
  behind: number | null = null;
  private phase: Phase | null = null;
  private spot: HideSpot | null = null;
  private wait = 0;
  private onDone?: (interrupted: boolean) => void;
  /** 段取りを始め直したら増える（前の段取りの walkTo の知らせを無視するため） */
  private run = 0;

  constructor(private readonly body: HideBody) {}

  get active(): boolean {
    return this.phase !== null;
  }

  /** 近くのウィンドウの後ろへ隠れに行く。隠れられるところがなければ、すぐ onDone(true) */
  start(stageWidth: number, onDone?: (interrupted: boolean) => void) {
    this.stop(true);
    const b = this.body;
    const spot = pickHideSpot(deskWindows(), b.x, b.floorY, b.height * PX_PER_METER, stageWidth);
    if (!spot) {
      onDone?.(true);
      return;
    }
    const run = ++this.run;
    this.spot = spot;
    this.onDone = onDone;
    this.phase = "approach";
    const half = HALF_WIDTH * PX_PER_METER;
    const go = () =>
      b.walkTo(spot.edge + spot.out * half * 1.6, (interrupted) => {
        if (run !== this.run) return;
        if (interrupted) return this.stop(true);
        this.enter();
      });
    // 宙（ウィンドウのふちの上など）にいたら、先に床へ下りる
    if (b.groundY < b.floorY - 1) {
      b.moveTo(b.x, b.floorY, (interrupted) => {
        if (run !== this.run) return;
        if (interrupted) this.stop(true);
        else go();
      });
    } else {
      go();
    }
  }

  /** やめる。後ろにいたら、切り抜きもやめる（その場で見える） */
  stop(interrupted: boolean) {
    const done = this.onDone;
    this.run++;
    this.phase = null;
    this.spot = null;
    this.behind = null;
    this.onDone = undefined;
    done?.(interrupted);
  }

  /** 毎フレーム呼ぶ。待つ段のときだけ時間を進める。隠れているウィンドウが閉じられたら、そこでやめる */
  update(dt: number) {
    if (!this.phase || !this.spot) return;
    if (this.behind !== null && !deskWindow(this.behind)) {
      this.stop(false);
      return;
    }
    if (this.phase !== "hidden" && this.phase !== "peek") return;
    this.wait -= dt;
    if (this.wait > 0) return;
    if (this.phase === "hidden") this.peek();
    else this.leave();
  }

  /** NEMU. を隠すもの（後ろにいるウィンドウと、それより前のもの） */
  covers() {
    return this.behind === null ? [] : coversOf(this.behind);
  }

  private enter() {
    const spot = this.spot!;
    const run = this.run;
    this.behind = spot.window.id;
    this.phase = "enter";
    const half = HALF_WIDTH * PX_PER_METER;
    this.body.walkTo(spot.edge - spot.out * half * 1.8, (interrupted) => {
      if (run !== this.run) return;
      if (interrupted) return this.stop(true);
      this.phase = "hidden";
      this.wait = HIDDEN_FOR;
    });
  }

  /** 端から半分だけ出る（顔と体の半分が見える。体の真ん中は、まだウィンドウの後ろ） */
  private peek() {
    const spot = this.spot!;
    const run = this.run;
    this.phase = "approach";
    this.body.walkTo(spot.edge - spot.out * HALF_WIDTH * PX_PER_METER * 0.3, (interrupted) => {
      if (run !== this.run) return;
      if (interrupted) return this.stop(true);
      this.phase = "peek";
      this.wait = PEEK_FOR;
    });
  }

  private leave() {
    const spot = this.spot!;
    const run = this.run;
    this.phase = "leave";
    this.body.walkTo(spot.edge + spot.out * HALF_WIDTH * PX_PER_METER * 2.2, (interrupted) => {
      if (run !== this.run) return;
      this.stop(interrupted);
    });
  }
}
