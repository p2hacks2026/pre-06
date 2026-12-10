import type { Ledge } from "./actor/sit";

// 画面の地図：デスクトップに出ているウィンドウ（見えている枠と重なりの順）。
// Tauri のアプリでは、ウィンドウが動いた・前に出たなどのたびにバックエンドが `desk` で知らせる（src-tauri/src/desk.rs）。
// 腰かけるふち（ledges）も同じ知らせで届く。ウィンドウの後ろに隠れる（actor/hide.ts）は、ここから前にあるウィンドウを読む。

/** デスクトップに出ているウィンドウ（NEMU. のウィンドウの左上からの CSS ピクセル）。src-tauri/src/desk.rs の WindowCss と同じ形 */
export interface DeskWindow {
  /** ウィンドウを見分ける番号（腰かけるふちの id と同じ） */
  id: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  title: string;
  /** 最前面のウィンドウ */
  topmost: boolean;
  /** タスクバー */
  taskbar: boolean;
}

/** バックエンドが知らせる画面の地図。windows は前にあるものから順に */
export interface DeskMap {
  windows: DeskWindow[];
  ledges: Ledge[];
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** いまの地図（前にあるウィンドウから順に） */
let current: DeskWindow[] = [];

export function setDesk(windows: readonly DeskWindow[]) {
  current = [...windows];
}

export function deskWindows(): readonly DeskWindow[] {
  return current;
}

export function deskWindow(id: number): DeskWindow | undefined {
  return current.find((w) => w.id === id);
}

/**
 * NEMU. がウィンドウ id の後ろにいるとき、NEMU. を隠すもの：そのウィンドウと、それより前にあるウィンドウ。
 * タスクバーは入れない（NEMU. はタスクバーより前に立つ。src-tauri/src/topmost.rs）。id のウィンドウがもうなければ空
 */
export function coversOf(id: number): Rect[] {
  const at = current.findIndex((w) => w.id === id);
  if (at < 0) return [];
  return current.slice(0, at + 1).filter((w) => !w.taskbar);
}

/**
 * 重なりあう四角を、重ならない四角に分ける（横に切った帯ごとに、横の区間をまとめる）。
 * clip-path の evenodd で穴をあけるとき、重なったところが穴にならずに戻ってしまうのを防ぐ
 */
export function disjoint(rects: readonly Rect[]): Rect[] {
  const live = rects.filter((r) => r.right > r.left && r.bottom > r.top);
  const ys = [...new Set(live.flatMap((r) => [r.top, r.bottom]))].sort((a, b) => a - b);
  const out: Rect[] = [];
  for (let i = 0; i + 1 < ys.length; i++) {
    const top = ys[i];
    const bottom = ys[i + 1];
    const spans = live
      .filter((r) => r.top <= top && r.bottom >= bottom)
      .map((r) => [r.left, r.right] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    let run: [number, number] | null = null;
    for (const [l, r] of spans) {
      if (run && l <= run[1]) {
        run[1] = Math.max(run[1], r);
        continue;
      }
      if (run) out.push({ left: run[0], top, right: run[1], bottom });
      run = [l, r];
    }
    if (run) out.push({ left: run[0], top, right: run[1], bottom });
  }
  return out;
}

/** 幅 width・高さ height の面から、holes（重ならない四角）をくりぬく clip-path。穴がなければ "none" */
export function clipWithHoles(width: number, height: number, holes: readonly Rect[]): string {
  if (holes.length === 0) return "none";
  const box = (r: Rect) => `M${r.left} ${r.top}H${r.right}V${r.bottom}H${r.left}Z`;
  const outer = box({ left: -1e4, top: -1e4, right: width + 1e4, bottom: height + 1e4 });
  return `path(evenodd, "${outer}${holes.map(box).join("")}")`;
}

export function inside(rects: readonly Rect[], x: number, y: number): boolean {
  return rects.some((r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom);
}
