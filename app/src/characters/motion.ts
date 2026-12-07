import * as THREE from "three";

// NEMU. の動きは、コードで骨を回して作る（動きのファイル VRMA は使わない）。
// 決めた理由は docs/decisions/008-motion-by-code.md。

/** 動かす骨。名前は VRM の humanoid の骨と同じ */
export const BONES = [
  "hips",
  "spine",
  "chest",
  "head",
  "leftShoulder",
  "rightShoulder",
  "leftUpperArm",
  "leftLowerArm",
  "rightUpperArm",
  "rightLowerArm",
  "leftHand",
  "rightHand",
  "leftUpperLeg",
  "leftLowerLeg",
  "rightUpperLeg",
  "rightLowerLeg",
  "leftFoot",
  "rightFoot",
] as const;
export type BoneName = (typeof BONES)[number];

/**
 * 体の骨。VRM の正規化した骨と同じ決まりにする：T ポーズで回転が 0、回す軸は体の向きにそろう（正面は +z、上は +y）。
 * 仮の体（placeholder.ts）も同じ決まりで作ってあるので、同じ動きのコードで動く。
 *
 * - 右腕は T ポーズで -x（画面の左）、左腕は +x を向く。z で回すと上下に、x で回すと前後に振れる
 * - 脚は真下を向く。x をマイナスに回すと前へ上がり、ひざ（LowerLeg）はプラスに回すと後ろへ曲がる
 * - 背骨（spine）は x をプラスに回すと前にかがむ
 * - 足（Foot）は x をプラスに回すとつま先が下がる（かかとが上がる）
 */
export interface Rig {
  bones: Partial<Record<BoneName, THREE.Object3D>>;
  /** ももとすねの長さ（メートル）。しゃがんでも足が床から離れないよう、腰を下げる量を計算するのに使う */
  thigh: number;
  shin: number;
  /** T ポーズで、すねが後ろへ傾いている角度（ラジアン。足首がひざより後ろにある分）。まっすぐなら省く */
  shinBack?: number;
}

/** 骨の角度（ラジアン。x・y・z の順に回す）。入っていない骨は T ポーズのまま */
export type Pose = Partial<Record<BoneName, THREE.Vector3>>;

/** 骨の角度を足す */
export function addRotation(pose: Pose, bone: BoneName, x: number, y: number, z: number) {
  const r = pose[bone] ?? (pose[bone] = new THREE.Vector3());
  r.x += x;
  r.y += y;
  r.z += z;
}

/** ポーズを骨に当てる。ポーズにない骨は T ポーズに戻す */
export function applyPose(rig: Rig, pose: Pose) {
  for (const name of BONES) {
    const node = rig.bones[name];
    const r = pose[name];
    if (node) node.rotation.set(r?.x ?? 0, r?.y ?? 0, r?.z ?? 0);
  }
}

/**
 * ひざを曲げる。amount は 0（立っている）〜 1（いちばん深くしゃがむ）。
 * 足が腰の真下に残るように、もも・すねの角度を決める。腰が下がる量（メートル）を返す
 */
export function bendLegs(pose: Pose, rig: Rig, amount: number): number {
  if (amount <= 0) return 0;
  const a = amount * 1.15; // ももを前に上げる角度
  const b = Math.asin(Math.min(1, (rig.thigh * Math.sin(a)) / rig.shin)); // すねを後ろに傾ける角度
  for (const side of ["left", "right"] as const) {
    addRotation(pose, `${side}UpperLeg`, -a, 0, 0);
    addRotation(pose, `${side}LowerLeg`, a + b, 0, 0);
  }
  // 前にかがんでバランスをとり、顔は前に向けたまま
  addRotation(pose, "spine", amount * 0.45, 0, 0);
  addRotation(pose, "head", -amount * 0.3, 0, 0);
  return rig.thigh * (1 - Math.cos(a)) + rig.shin * (1 - Math.cos(b));
}

/** 足首からつま先の先までの長さと、靴の底の長さ（つま先からかかとまで）の目安（脚の長さとの比） */
const TOE_PER_LEG = 0.28;
const SOLE_PER_LEG = 0.41;

/**
 * 体重を片足に乗せかえる：両足を床に置いたまま、腰を横へ x メートル動かす（プラスで体の左へ）。
 * 床を底辺、両脚を辺とした形の頂点（腰）が、床と平行に動く。両脚を同じ角度だけ横へ傾け、足の裏は床と平行のままにする。
 * 体重が乗っていないほうの足は、つま先を床につけたまま、かかとを heel メートルだけ浮かす（その分だけ、ひざがゆるむ）。
 * 体そのものを横へ動かすのは、呼ぶ側の仕事。腰が下がる量（メートル）を返す
 */
export function shiftWeight(pose: Pose, rig: Rig, x: number, heel: number): number {
  const leg = rig.thigh + rig.shin;
  const tilt = Math.asin(Math.min(1, Math.max(-1, x / leg)));
  for (const side of ["left", "right"] as const) {
    // z をマイナスに回すと、脚の下の端が体の右（-x）へ行く（腰が左へ動いた分、足を元の場所に残す）
    addRotation(pose, `${side}UpperLeg`, 0, 0, -tilt);
    addRotation(pose, `${side}Foot`, 0, 0, tilt);
  }
  if (heel > 0 && x !== 0) {
    const side = x > 0 ? "right" : "left";
    const back = rig.shinBack ?? 0;
    // ももを前へ a だけ上げたとき、足首が腰の真下に残るように、すねを後ろへ傾ける角度（b）と、足首が上がる高さ（up）
    const bend = (a: number) => {
      const b = Math.asin(Math.min(1, Math.sin(back) + (rig.thigh * Math.sin(a)) / rig.shin)) - back;
      return { b, up: rig.thigh * (1 - Math.cos(a)) + rig.shin * (Math.cos(back) - Math.cos(back + b)) };
    };
    // つま先を中心に、かかとを heel だけ浮かす足の角度（toe）と、そのときに足首が上がる高さ
    const toe = Math.asin(Math.min(1, heel / (leg * SOLE_PER_LEG)));
    const up = leg * TOE_PER_LEG * Math.sin(toe);
    // 足首がその高さになる a を、はさみうちで探す
    let lo = 0;
    let hi = 1;
    for (let n = 0; n < 16; n++) {
      const mid = (lo + hi) / 2;
      if (bend(mid).up < up) lo = mid;
      else hi = mid;
    }
    const a = (lo + hi) / 2;
    const { b } = bend(a);
    addRotation(pose, `${side}UpperLeg`, -a, 0, 0);
    addRotation(pose, `${side}LowerLeg`, a + b, 0, 0);
    // すねが後ろへ傾いた分（b）を戻してから、つま先を下げる
    addRotation(pose, `${side}Foot`, toe - b, 0, 0);
  }
  return leg * (1 - Math.cos(tilt));
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const euler_ = new THREE.Euler();
const shape_ = new THREE.Quaternion();
const fix_ = new THREE.Quaternion();
const back_ = new THREE.Quaternion();

/**
 * 体の向きを変えても、両足を床の元の場所に、元の向きのまま残す（きょろきょろで上半身をひねるとき、足が床の上で回らないように）。
 * 体全体は、足もとの真ん中を通る縦の軸で yaw だけ回り、腰の骨はさらに twist だけ回っているとする（ラジアン。プラスで体の左へ向く）。
 * half は骨盤の真ん中から脚のつけ根までの横の長さ、front は足もとの真ん中から骨盤までの前後の長さ（メートル）。
 * 脚を、これまでに決めた形（ひざの曲げ、横への傾き）のまま、つけ根でひねり戻す。つけ根が動いた分だけ脚を前後・左右に傾けて、
 * 足首を元の場所へ戻す。ほかの脚の動きを全部足したあとに呼ぶ。腰が下がる量（メートル）を返す
 */
export function plantFeet(pose: Pose, rig: Rig, half: number, front: number, yaw: number, twist: number): number {
  const turn = yaw + twist;
  if (turn === 0) return 0;
  const leg = rig.thigh + rig.shin;
  const unit = (v: number) => Math.min(1, Math.max(-1, v));
  let drop = 0;
  for (const [side, sign] of [
    ["left", 1],
    ["right", -1],
  ] as const) {
    // 脚のつけ根の場所（上から見た x・z。足もとの真ん中から）。腰の骨が回ってから、体全体が回る
    const x = sign * half * Math.cos(twist);
    const z = front - sign * half * Math.sin(twist);
    const dx = sign * half - (x * Math.cos(yaw) + z * Math.sin(yaw));
    const dz = front - (-x * Math.sin(yaw) + z * Math.cos(yaw));
    // ひねり戻した脚は、画面の向きにそろう。x をマイナスに回すと足首が前へ、z をプラスに回すと体の左へ動く
    const pitch = -Math.asin(unit(dz / leg));
    const tilt = Math.asin(unit(dx / leg));
    const r = pose[`${side}UpperLeg`] ?? (pose[`${side}UpperLeg`] = new THREE.Vector3());
    shape_.setFromEuler(euler_.set(r.x, r.y, r.z, "XYZ"));
    fix_.setFromEuler(euler_.set(pitch, 0, tilt, "XYZ"));
    back_.setFromAxisAngle(Y_AXIS, -turn);
    euler_.setFromQuaternion(shape_.premultiply(fix_).premultiply(back_), "XYZ");
    r.set(euler_.x, euler_.y, euler_.z);
    // 足の裏は床と平行に、つま先は元の向きのまま
    addRotation(pose, `${side}Foot`, -pitch, 0, -tilt);
    drop = Math.max(drop, leg * (1 - Math.cos(pitch) * Math.cos(tilt)));
  }
  return drop;
}

/**
 * 歩く動きを足す。phase は足の運びの進み（ラジアン。π で1歩）、weight は 0〜1 の歩いている度合い。
 * 腰が上下する量（メートル。下がる向き）を返す
 */
export function walkPose(pose: Pose, phase: number, weight: number): number {
  if (weight <= 0) return 0;
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const w = weight;
  // 脚を前後に振る。前に振り出している脚のひざを曲げる
  addRotation(pose, "leftUpperLeg", -0.55 * s * w, 0, 0);
  addRotation(pose, "rightUpperLeg", 0.55 * s * w, 0, 0);
  addRotation(pose, "leftLowerLeg", (0.15 + 0.8 * Math.max(0, c)) * w, 0, 0);
  addRotation(pose, "rightLowerLeg", (0.15 + 0.8 * Math.max(0, -c)) * w, 0, 0);
  // 腕は脚と逆に振る
  addRotation(pose, "leftUpperArm", 0.5 * s * w, 0, 0);
  addRotation(pose, "rightUpperArm", -0.5 * s * w, 0, 0);
  // ひじを曲げる（右腕は y をプラス、左腕はマイナスに回すと前に曲がる）
  addRotation(pose, "leftLowerArm", 0, -0.4 * w, 0);
  addRotation(pose, "rightLowerArm", 0, 0.4 * w, 0);
  // 腰を少しひねり、前に傾ける
  addRotation(pose, "hips", 0, 0.12 * s * w, 0);
  addRotation(pose, "spine", 0.08 * w, -0.12 * s * w, 0);
  // 脚が開いたときに腰が下がる
  return 0.03 * w * Math.abs(s);
}
