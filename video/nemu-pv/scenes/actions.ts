import { PX_PER_METER } from "./src/stage";import {BPM, beatPhase, energyAt} from "./beats";import {LINES} from "./lines";
const PRE = 2;
export const SCENE_A_END = 25.4;
const START_X = 600;
const DEBUG = false;
/** 曲のウィンドウ（舞台の座標）。上のふちにネムが腰かける */
export const PLAYER: Rect = { x: 800, y: 300, w: 380, h: 250 };
const T = {
  wake: 0.3,
  hop: 1.2,
  patIn: 9.0,
  patFrom: 9.5,
  patTo: 12.5,
  grab: 13.0,
  bumpAt: 15.0,
  down: 15.9,
  release: 16.7,
  player: 18.6,
  music: 18.9,
  grab2: 22.0,
  sit: 23.0,
} as const;

type Pointer = { x: number; y: number; kind: CursorKind; press?: number } | null;
/** つかんだところ（焼き出しで決まる。カーソルを描くのにも使う） */
const grip: { a: { x: number; y: number } | null; b: { x: number; y: number } | null; sitY: number | null } = { a: null, b: null, sitY: null };

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const ease = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const span = (t: number, a: number, b: number) => ease((t - a) / (b - a));

/** t 秒（動画の頭から）のカーソル。head はそのコマのネムの頭 */
function pointerAt(t: number, head: Head): Pointer {
  if (t < 0) return null;
  if (t < T.patIn) {
    // 画面の右下から入ってきて、ネムの横で止まる（スマホを見ていたネムが、はっと気づく）
    const u = span(t, T.wake, T.wake + 0.8);
    const away = span(t, 3.0, 4.2);
    return { x: lerp(1150, head.x + 110, u) + away * 260, y: lerp(640, head.y + 70, u) - away * 60, kind: "arrow" };
  }
  if (t < T.patFrom) {
    const u = span(t, T.patIn, T.patFrom);
    return { x: lerp(head.x + 370, head.x + head.r * 0.6, u), y: lerp(head.y + 10, head.y - head.r * 0.35, u), kind: u > 0.6 ? "hand" : "arrow" };
  }
  if (t < T.patTo) {
    // 頭の上を左右に撫でる（1 秒に 1.6 往復）
    const s = Math.sin((t - T.patFrom) * Math.PI * 2 * 1.6);
    return { x: head.x + s * head.r * 0.75, y: head.y - head.r * 0.35 + Math.abs(s) * head.r * 0.12, kind: "hand" };
  }
  if (t < T.grab) {
    const u = span(t, T.patTo, T.grab);
    return { x: head.x + lerp(0, 0, u), y: head.y + lerp(-head.r * 0.35, head.r * 2.0, u), kind: u > 0.5 ? "grab" : "hand" };
  }
  if (t < T.release + 0.6) {
    // つかんで、ぐいっと上へ（画面の上の端に頭をぶつける）→ 少しぶらぶら → 床へ下ろしてはなす
    const g = grip.a ?? { x: head.x, y: head.y + head.r * 2 };
    const up = span(t, T.grab + 0.15, T.bumpAt);
    const down = span(t, T.down, T.release);
    const sway = Math.sin((t - T.grab) * 5) * 18 * (1 - down) * up;
    const y = lerp(g.y, g.y - 520, up) + down * 470;
    return { x: g.x + sway + down * 40, y, kind: t < T.release ? "grab" : "arrow" };
  }
  if (t < T.grab2) {
    const u = span(t, T.release + 0.6, T.release + 1.6);
    const to = span(t, T.grab2 - 0.8, T.grab2);
    return { x: lerp(head.x + 80, 1080, u) + to * (head.x - 1080), y: lerp(head.y + 260, 610, u) + to * (head.y + head.r * 2 - 610), kind: to > 0.6 ? "grab" : "arrow" };
  }
  {
    // つかんで、曲のウィンドウの上のふちへ運んで、はなす
    const g = grip.b ?? { x: head.x, y: head.y + head.r * 2 };
    const u = span(t, T.grab2 + 0.1, T.sit - 0.1);
    const lift = Math.sin(u * Math.PI) * -60;
    const after = span(t, T.sit + 0.3, T.sit + 1.3);
    const tx = PLAYER.x + PLAYER.w * 0.55;
    return { x: lerp(g.x, tx, u) + after * 150, y: lerp(g.y, grip.sitY ?? PLAYER.y - 20, u) + lift + after * 200, kind: t < T.sit ? "grab" : "arrow" };
  }
}

const cues: Cue[] = [
  { at: 0, run: (a) => { a.setDynamicIdle(false); a.playIdle("phone"); } },
  { at: PRE + T.hop, run: (a) => { a.setEmotion("happy"); a.react("success"); } },
  { at: PRE + 4.5, run: (a) => a.setEmotion("neutral") },
  { at: PRE + T.patFrom, run: (a) => a.setEmotion("happy") },
  { at: PRE + T.grab, run: (a) => a.setEmotion("surprised") },
  { at: PRE + T.release + 0.8, run: (a) => a.setEmotion("neutral") },
  { at: PRE + T.player, run: (a) => a.setLedges([{ id: 1, left: PLAYER.x, right: PLAYER.x + PLAYER.w, y: PLAYER.y, bottom: PLAYER.y + PLAYER.h }]) },
  { at: PRE + T.music + 0.4, run: (a) => a.setEmotion("happy") },
];
// ネムが話しているあいだは、アプリと同じく talking にする（使う人のほうを向く・口が動く）
for (const l of LINES) {
  if (l.who !== "nemu" || l.at >= SCENE_A_END) continue;
  cues.push({ at: PRE + l.at, run: (a) => { a.talking = true; } }, { at: PRE + l.at + l.dur, run: (a) => { a.talking = false; } });
}
// 曲が鳴っていることを、アプリのバックエンドと同じく 0.1 秒ごとに体へ伝える（動画の秒 = 曲の秒）
for (let t = T.music; t < SCENE_A_END; t += 0.1) {
  cues.push({ at: PRE + t, run: (a) => a.setMusic({ playing: true, song: 1, bpm: BPM, phase: beatPhase(t), confidence: 0.9, energy: energyAt(t) }) });
}

let holding = false;
function tick(a: Actor, bakeT: number) {
  const t = bakeT - PRE;
  const h = a.headSpot;
  const p = pointerAt(t, { x: h.x, y: h.y, r: h.r, crown: a.crownY });
  a.setCursor(p ? { x: p.x, y: p.y } : null);
  if (!p) return;
  const grabbing = (t >= T.grab && t < T.release) || (t >= T.grab2 && t < T.sit);
  if (grabbing && !holding) {
    a.grab(p.x, p.y);
    if (t < T.release) grip.a = { x: p.x, y: p.y };
    else {
      grip.b = { x: p.x, y: p.y };
      // お尻がちょうどウィンドウの上のふちに来る高さへ運ぶ（足もと = ふち + 座る高さ）
      const seat = (a as unknown as { seatHeight: number }).seatHeight * PX_PER_METER;
      grip.sitY = PLAYER.y + seat + (p.y - a.feetY);
    }
    holding = true;
  } else if (grabbing) {
    a.dragTo(p.x, p.y);
  } else if (holding) {
    a.letGo();
    holding = false;
  }
}

const CAM: CamKey[] = [
  { t: 0, zoom: 1.3, cx: "head", cy: 420, dx: 60 },
  { t: T.patIn, zoom: 1.85, cx: "head", cy: 380, dx: 30 },
  { t: T.grab + 0.3, zoom: 1.2, cx: 620, cy: "top" },
  { t: T.release + 0.3, zoom: 1.5, cx: "head", cy: 430, dx: 40 },
  { t: T.player, zoom: 1.12, cx: 800, cy: 360 },
];

/** 撫でているあいだのハート・頭をぶつけたときの漫符（焼き出しで体から届いた合図から） */
function fxOf(events: { frame: number; kind: string }[]): { kind: EffectKind; at: number }[] {
  const out: { kind: EffectKind; at: number }[] = [];
  let lastHeart = -99;
  for (const e of events) {
    if (e.kind === "pat-stroke" && e.frame - lastHeart >= 14) {
      out.push({ kind: "heart", at: e.frame });
      lastHeart = e.frame;
    }
    if (e.kind === "head-bump") out.push({ kind: "shock", at: e.frame });
  }
  return out;
}


export {PRE, tick, pointerAt, cues, CAM, fxOf, grip, START_X};
