import * as THREE from "three";
import type { Motion } from "../character";
import { idleWeight } from "./idle-pose";
import type { BoneName, Pose } from "./motion";
import clip from "./clips/wander-mocap.json";

// 待機の動き wander（ふらふら歩いて、振り返って画面の奥を眺め、正面へ戻る）。
// 人の動きを撮った動画から作った動き（モーションキャプチャ）を、NEMU. の正規化した骨に焼いたデータで流す。
// データの作り方は tools/mocap-wander/。最初と最後は腕を下ろして立った形なので、ほかの待機の形から重みでつなぐ。

const bones = clip.bones as BoneName[];
/** side が -1 のときは、左右を入れかえた動き（反対の向きへ歩いて、反対回りに振り返る） */
const mirrorName = (b: BoneName) =>
  (b.startsWith("left") ? b.replace("left", "right") : b.startsWith("right") ? b.replace("right", "left") : b) as BoneName;
const frames = clip.frames.map(({ hips, rotations }) => ({
  hips: new THREE.Vector3().fromArray(hips),
  rotations: rotations.map((q) => new THREE.Quaternion().fromArray(q).normalize()),
}));
const mirrored = frames.map(({ hips, rotations }) => {
  const r: THREE.Quaternion[] = [];
  bones.forEach((b, i) => {
    const q = rotations[i];
    r[bones.indexOf(mirrorName(b))] = new THREE.Quaternion(q.x, -q.y, -q.z, q.w);
  });
  return { hips: new THREE.Vector3(-hips.x, hips.y, hips.z), rotations: r };
});
const last = frames.length - 1;

/** 動きの長さ（秒） */
export const WANDER_TIME = last * clip.frameTime;
/**
 * 体が facing（ラジアン。0 が正面、プラスで画面の右を向く）を向いて side の側の動きをするとき、
 * 体が画面の左右へどこまで出るか（腰の高さの何倍か。left は 0 以下、right は 0 以上）。腰が動く量に、足と腕の分を足した長さ。
 * 動きは体の向きのまま流すので（体から見て左へ歩き、前へ出て、振り返る）、画面の上での行き先は体の向きで変わる。
 * 画面の端や乗っている枠の端で、歩く先に場所があるかを見るのに使う
 */
export function wanderSpan(side: number, facing: number): { left: number; right: number } {
  const c = Math.cos(facing);
  const s = Math.sin(facing);
  let left = 0;
  let right = 0;
  for (const f of side < 0 ? mirrored : frames) {
    const x = f.hips.x * c + f.hips.z * s;
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return { left: left - 0.3, right: right + 0.3 };
}

const q = new THREE.Quaternion();
const hipsBone = bones.indexOf("hips");
const ahead = new THREE.Vector3();

/**
 * wander のいまのコマで、腰がどこにあって、体がどちらを向いているか（動きを途中で止めて、その場所・その向きのまま立つのに使う）。
 * shift は体の左へ、slide は前へ（メートル）。yaw は、動きを始めたときの体の向きから回った角度（ラジアン。-π〜π）。
 * w はこの動きの重み、hipsY は立っているときの腰の高さ（メートル）
 */
export function wanderAt(i: { t: number; side: number }, w: number, hipsY: number): { shift: number; slide: number; yaw: number } {
  const data = i.side < 0 ? mirrored : frames;
  const f = THREE.MathUtils.clamp(i.t / clip.frameTime, 0, last);
  const n = Math.min(Math.floor(f), last - 1);
  const k = f - n;
  q.copy(data[n].rotations[hipsBone]).slerp(data[n + 1].rotations[hipsBone], k);
  from.identity().slerp(q, w);
  ahead.set(0, 0, 1).applyQuaternion(from);
  hip.copy(data[n].hips).lerp(data[n + 1].hips, k).multiplyScalar(hipsY * w);
  return { shift: hip.x, slide: hip.z, yaw: Math.atan2(ahead.x, ahead.z) };
}
const from = new THREE.Quaternion();
const euler = new THREE.Euler();
const hip = new THREE.Vector3();

/** 腰の動き（メートル）。shift は体の左へ、slide は前へ、up は上へ。w はこの動きの重み */
export interface WanderResult {
  w: number;
  shift: number;
  slide: number;
  up: number;
}

/**
 * wander の形を、重みの分だけポーズに置きかえる。hipsY は、このキャラの立っているときの腰の高さ（メートル）
 */
export function poseWander(pose: Pose, m: Motion, hipsY: number): WanderResult {
  const i = m.idle;
  if (!i || i.act !== "wander") return { w: 0, shift: 0, slide: 0, up: 0 };
  const w = idleWeight(m);
  if (w <= 0) return { w: 0, shift: 0, slide: 0, up: 0 };
  const data = i.side < 0 ? mirrored : frames;
  const f = THREE.MathUtils.clamp(i.t / clip.frameTime, 0, last);
  const n = Math.min(Math.floor(f), last - 1);
  const k = f - n;
  const a = data[n];
  const b = data[n + 1];
  for (let j = 0; j < bones.length; j++) {
    const r = pose[bones[j]] ?? (pose[bones[j]] = new THREE.Vector3());
    q.copy(a.rotations[j]).slerp(b.rotations[j], k);
    // 腰は後ろを向くほど回るので、角度のまま混ぜると大回りする。回転（クォータニオン）で混ぜる
    from.setFromEuler(euler.set(r.x, r.y, r.z));
    euler.setFromQuaternion(from.slerp(q, w));
    r.set(euler.x, euler.y, euler.z);
  }
  hip.copy(a.hips).lerp(b.hips, k).multiplyScalar(hipsY * w);
  return { w, shift: hip.x, slide: hip.z, up: hip.y };
}
