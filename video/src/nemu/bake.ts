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
export type Baked = {
  scene: THREE.Scene;
  /** f コマ目のポーズにする */
  pose: (frame: number) => void;
  /** f コマ目の頭（CSS ピクセル） */
  heads: Head[];
  frames: number;
};

/** 開き直しても同じ動きになるように、乱数をそろえる（検証画面と同じ） */
export function seeded(seed = 365) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export async function bake(seconds: number, cues: Cue[], startX = STAGE.width / 2): Promise<Baked> {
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
  actor.update(0);
  const byFrame = new Map<number, Cue[]>();
  for (const cue of cues) {
    const f = Math.round(cue.at * FPS);
    byFrame.set(f, [...(byFrame.get(f) ?? []), cue]);
  }
  const heads: Head[] = [];
  const pose = await record(actor, body.object.parent!, vrm, seconds, (frame) => {
    const h = actor.headSpot;
    heads[frame] = { x: h.x, y: h.y, r: h.r, crown: actor.crownY };
    for (const cue of byFrame.get(frame) ?? []) cue.run(actor);
  });
  return { scene, pose, heads, frames: heads.length };
}
