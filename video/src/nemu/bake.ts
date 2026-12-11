// アプリの本物の体（VRM）と動き（Actor）を、固定の刻みで動かしてコマごとのポーズを焼き出す。
// 動きはアプリと同じコードで出したもので、動画のために動きを足したり書きかえたりはしない。
import * as THREE from "three";
import { Actor } from "../../../app/src/actor";
import { loadVrmCharacter } from "../../../app/src/characters/vrm";
import { FPS, record } from "../../../app/src/inspector/timeline";
import { PX_PER_METER } from "../../../app/src/stage";
import vrmUrl from "../../../app/public/models/nemu.vrm";

/** 体が動く舞台（CSS ピクセル）。動画では、これを拡大して写す */
export const STAGE = { width: 1280, height: 720, floorY: 672 };

/** at 秒（焼き出しの頭から）に Actor へ送る指示 */
export type Cue = { at: number; run: (actor: Actor) => void };
export type Head = { x: number; y: number; r: number; crown: number };
/** 焼き出しのあいだに体から届いたこと（撫でた手の往復・頭をぶつけた）。ハートなどを出すのに使う */
export type BakeEvent = { frame: number; kind: "pat-start" | "pat-stroke" | "pat-end" | "head-bump"; x?: number; y?: number };
export type BakeOptions = {
  startX?: number;
  /** 毎コマ、指示の前に呼ぶ（カーソルを動かす・つかんで動かすなど）。t は焼き出しの頭からの秒 */
  tick?: (actor: Actor, t: number) => void;
  /** 始める前に一度だけ呼ぶ（足場のウィンドウを置くなど） */
  setup?: (actor: Actor) => void;
};
export type Baked = {
  scene: THREE.Scene;
  /** f コマ目のポーズにする */
  pose: (frame: number) => void;
  /** f コマ目の頭（CSS ピクセル） */
  heads: Head[];
  /** f コマ目の体の x（CSS ピクセル）と、つかまれているか */
  xs: number[];
  events: BakeEvent[];
  frames: number;
};

/** 開き直しても同じ動きになるように、乱数をそろえる（検証画面と同じ） */
export function seeded(seed = 365) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export async function bake(seconds: number, cues: Cue[], options: BakeOptions = {}): Promise<Baked> {
  const startX = options.startX ?? STAGE.width / 2;
  const { body, vrm } = await loadVrmCharacter(vrmUrl, seeded());
  const scene = new THREE.Scene();
  // 明かりはアプリの舞台（stage.ts）と同じ
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const light = new THREE.DirectionalLight(0xffffff, 1.6);
  light.position.set(1, 2, 2);
  scene.add(light);
  const { width, height, floorY } = STAGE;
  const actor = new Actor({
    scene, width, height, floorY,
    toWorld: (x, y) => new THREE.Vector3(x / PX_PER_METER, (height - y) / PX_PER_METER, 0),
    clipInside() {},
  }, body, seeded(7));
  actor.placeAt(startX);
  // 起動したばかりの体は「定位置（画面の右）」にいる扱いで、毎コマ右へ戻される。置いた場所に立たせる
  (actor as unknown as { atHome: boolean }).atHome = false;
  options.setup?.(actor);
  actor.update(0);
  const events: BakeEvent[] = [];
  let now = 0;
  actor.onPat = (e) => {
    if (e.type === "start") events.push({ frame: now, kind: "pat-start" });
    if (e.type === "stroke") events.push({ frame: now, kind: "pat-stroke", x: e.x, y: e.y });
    if (e.type === "end") events.push({ frame: now, kind: "pat-end" });
  };
  actor.onHeadBump = () => events.push({ frame: now, kind: "head-bump" });
  const byFrame = new Map<number, Cue[]>();
  for (const cue of cues) {
    const f = Math.round(cue.at * FPS);
    byFrame.set(f, [...(byFrame.get(f) ?? []), cue]);
  }
  const heads: Head[] = [];
  const xs: number[] = [];
  const pose = await record(actor, body.object.parent!, vrm, seconds, (frame) => {
    now = frame;
    const h = actor.headSpot;
    heads[frame] = { x: h.x, y: h.y, r: h.r, crown: actor.crownY };
    xs[frame] = h.x;
    options.tick?.(actor, frame / FPS);
    for (const cue of byFrame.get(frame) ?? []) cue.run(actor);
  });
  return { scene, pose, heads, xs, events, frames: heads.length };
}
