import * as THREE from "three";
import type { Motion } from "../character";
import { gestureState, idleWeight } from "./idle-pose";
import { poseMocapSwing } from "./swing-mocap";
import { addRotation, type BoneName, type Pose, type Rig, squatLegs } from "./motion";

// 人型が、ふちに腰かける（`sit`）ときの骨の角度。いつ座る・立つかはアプリ（actor/sit.ts）が決め、ここは形だけを決める。
// 骨の決まりは motion.ts（脚は x をマイナスに回すと前へ上がり、ひざはプラスで後ろへ曲がる。足は x をプラスでつま先が下がる。
// 腕は x をプラスに回すと後ろへ振れる。背骨は x をプラスで前にかがむ。頭は x をプラスでうつむく）。

/**
 * 腰かけた脚の形（ラジアン）。thigh：ももを前へ上げる角度（π/2 で水平。少し下げて、ひざがお尻より少し低い）。
 * knee：ひざを曲げる角度（thigh と同じで、すねが真下に下がる）。foot：力を抜いて、つま先が少し下がる
 */
const SEAT = { thigh: 1.42, knee: 1.5, foot: 0.4 };
/** 腰かけて、画面の真ん中のほうへ斜めに向く角度（ラジアン）。正面のままだと、脚を前後に振っても見えない。顔は使う人のほうへ戻す */
export const SIT_YAW = 0.42;
/** お尻の下の厚み（メートル）。脚のつけ根の骨からこれだけ下が、ふちにのる */
export const SEAT_PAD = 0.07;

/**
 * 腰かけたとき、ふちの前の面（ウィンドウ・タスクバーの手前の面）が、腰の真ん中からどれだけ手前にあるか（メートル）。
 * 太ももはふちの上でほぼ水平に前へ出て、画面のまん中のほうへ斜めに向く（SIT_YAW）。その中ほどまでが台にのる
 */
export function seatDepthOf(rig: Rig): number {
  return rig.thigh * 0.5 * Math.cos(SIT_YAW);
}
/** 座る・立つ途中の、しゃがんで足をふちの上にのせた形（actor の しゃがむ と同じ深さ） */
const TUCK = { thigh: 2.1, shin: 0.55 };
/** 腰かけて、ふちに手をつく：腕を後ろへ引く角度、体から開く角度（マイナスで開く）、ひじ、手首を上へ反らす角度 */
const HANDS = { back: 0.38, open: -0.08, elbow: 0.12, wrist: 0.9 };
/** 腰かけているとき、背中を少し丸める・頭を起こす角度 */
const SLOUCH = { spine: 0.07, chest: 0.04, head: -0.08 };
/**
 * 足ぶらぶら（swing）：1 往復の長さ（秒）、すねを振る角度、足首が遅れてついてくる角度と遅れ（ラジアン）。
 * じっと座っているあいだも、ゆっくり小さく振る（DANGLE）
 */
const SWING = { time: 1.25, shin: 0.5, thigh: 0.07, foot: 0.32, lag: 1.1 };
const DANGLE = { time: 3.4, shin: 0.07, foot: 0.05 };

const LEGS: BoneName[] = ["leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg", "rightLowerLeg", "rightFoot"];

/** 座っているあいだ、腕を使う待機の動き（ふちから手を離す） */
const ARM_ACTS = new Set(["look", "yawn", "stretch", "scratch", "phone", "doze", "startle", "earScratch", "eyeRub", "holdLaugh", "fingerPlay", "chinRest", "handsBack", "deskNap", "kneeHug", "heelFix", "hairSweep", "tidy", "pointOut"]);

export interface SitResult {
  /** 体が下がる量（メートル）。脚で決まる分と置きかえる（ほかの動きの drop に、腰かけている度合いで混ぜる） */
  drop: number;
  /** 腰かけている度合い（0〜1）。ほかの動きの、脚で決まる分（rise・shift）を、この分だけ消す */
  k: number;
  /** 顔を使う人のほうへ戻すのに、胸と頭を回した角度（ラジアン。体の向きに足した分）。目線を向けるときに差し引く */
  turn: number;
}

/**
 * 腰かける形を、ポーズに足す。ほかの動き（待機・撫でられる）を全部足したあとに呼ぶ：
 * 脚は、ほかの動きで決まった形から、腰かけた形へ k の度合いで置きかえる（上半身の動きは、そのまま残す）。
 * seatHeight は、立っているときの足もとから、お尻をのせる高さまで（メートル）
 */
export function poseSit(pose: Pose, rig: Rig, m: Motion, seatHeight: number, before: number, mocap = false): SitResult | null {
  const s = m.sit;
  if (!s || s.k <= 0 && s.tuck <= 0) return null;
  // 腰かけた脚・しゃがんだ脚の形を、別に作ってから混ぜる
  const seat: Pose = {};
  for (const side of ["left", "right"] as const) {
    addRotation(seat, `${side}UpperLeg`, -SEAT.thigh, 0, 0);
    addRotation(seat, `${side}LowerLeg`, SEAT.knee, 0, 0);
    addRotation(seat, `${side}Foot`, SEAT.foot, 0, 0);
  }
  swingLegs(seat, m, mocap);
  // 片膝を抱える・靴のかかとを直す：片足を、手の届くところへ引き上げる
  const act = m.idle?.act;
  if (act === "kneeHug" || act === "heelFix") {
    const side = m.idle!.side > 0 ? "right" : "left";
    const sign = side === "right" ? 1 : -1;
    const up = gestureState(m)?.second ?? 0;
    const hug = act === "kneeHug";
    addRotation(seat, `${side}UpperLeg`, (hug ? -0.95 : -0.9) * up, hug ? 0 : sign * 0.35 * up, 0);
    addRotation(seat, `${side}LowerLeg`, (hug ? 0.75 : 0.8) * up, 0, hug ? 0 : sign * 0.35 * up);
    addRotation(seat, `${side}Foot`, -0.3 * up, 0, 0);
  }
  const tuck: Pose = {};
  const squat = squatLegs(tuck, rig, TUCK.thigh, TUCK.shin);
  const k = Math.max(s.k, s.tuck);
  for (const bone of LEGS) {
    const now = pose[bone] ?? (pose[bone] = new THREE.Vector3());
    const a = seat[bone]!;
    const b = tuck[bone]!;
    // 腰かけた形としゃがんだ形を tuck で混ぜ、いまの形からそこへ k だけ近づける
    now.x += (a.x + (b.x - a.x) * s.tuck - now.x) * k;
    now.y += (a.y + (b.y - a.y) * s.tuck - now.y) * k;
    now.z += (a.z + (b.z - a.z) * s.tuck - now.z) * k;
  }
  // 腰が下がる量：腰かけた（お尻がふちにのる）としゃがんだ（足がふちにのる）を混ぜる
  const drop = (seatHeight + (squat.drop - seatHeight) * s.tuck) * s.k + squat.drop * s.tuck * (1 - s.k);

  // ---- 上半身 ----
  const seated = s.k;
  addRotation(pose, "spine", SLOUCH.spine * seated + 0.45 * s.lean + 0.07 * s.settle - 0.06 * s.alert, 0, 0);
  addRotation(pose, "chest", SLOUCH.chest * seated + 0.2 * s.lean + 0.04 * s.settle, 0, 0);
  // 前へかがんでも、顔は前を向いたまま。はっと顔を上げる
  const facing = SIT_YAW * s.face * s.k * (1 - s.tuck);
  addRotation(pose, "head", SLOUCH.head * seated - 0.38 * s.lean - 0.05 * s.settle - 0.2 * s.alert, -facing * 0.55, 0);
  addRotation(pose, "chest", 0, -facing * 0.2, 0);
  // はっとして、肩がすくむ
  addRotation(pose, "rightShoulder", 0, 0, -0.2 * s.alert);
  addRotation(pose, "leftShoulder", 0, 0, 0.2 * s.alert);
  // ふちに手をつく。腕を使う待機の動き・押す動き（パネル）のあいだは、手を離す
  const idle = m.idle && ARM_ACTS.has(m.idle.act) ? idleWeight(m) : 0;
  const free = (1 - idle) * (1 - (m.tap?.k ?? 0));
  const h = s.hands * free;
  for (const side of ["right", "left"] as const) {
    const sign = side === "right" ? 1 : -1;
    // 立つ前にかがむと、手でふちを押す（ひじが伸びて、肩が上がる）
    const push = s.lean;
    addRotation(pose, `${side}UpperArm`, HANDS.back * h - 0.25 * push * h, 0, sign * (HANDS.open * h - 0.12 * push * h));
    addRotation(pose, `${side}LowerArm`, 0, sign * HANDS.elbow * h * (1 - push), 0);
    addRotation(pose, `${side}Hand`, 0, 0, sign * HANDS.wrist * h);
  }
  // 場所を譲る（scoot）：腰を少し浮かせる
  const hover = act === "scoot" ? 0.035 * (gestureState(m)?.touch ?? 0) : 0;
  return { drop: before + (drop - before) * k - hover, k, turn: -facing * 0.75 };
}

/** 腰かけた脚を、ぶらぶら振る（待機の swing）。じっと座っているあいだも、ゆっくり小さく振る */
function swingLegs(seat: Pose, m: Motion, mocap: boolean) {
  const i = m.idle;
  const a = i?.act === "swing" ? idleWeight(m) : 0;
  if (mocap && i?.act === "swing") poseMocapSwing(seat, m, "legs");
  const proceduralSwing = mocap ? 0 : a;
  const t = m.time;
  const fast = (2 * Math.PI * t) / SWING.time;
  const slow = (2 * Math.PI * t) / DANGLE.time;
  for (const [side, phase] of [["left", 0], ["right", Math.PI]] as const) {
    // すねを前後に振る（前へ上がるのはマイナス）。足首は少し遅れてついてくる（フォロースルー）
    const shin = -Math.sin(fast + phase) * SWING.shin * proceduralSwing - Math.sin(slow + phase) * DANGLE.shin * (1 - a);
    addRotation(seat, `${side}LowerLeg`, shin, 0, 0);
    addRotation(seat, `${side}UpperLeg`, Math.sin(fast + phase - 0.4) * SWING.thigh * proceduralSwing, 0, 0);
    addRotation(seat, `${side}Foot`,
      Math.sin(fast + phase - SWING.lag) * SWING.foot * proceduralSwing + Math.sin(slow + phase - 0.8) * DANGLE.foot * (1 - a), 0, 0);
  }
}

/**
 * 足ぶらぶらのあいだの上半身：脚の振りに合わせて、体が小さく左右にゆれ、頭が逆へかたむく（たのしそうに）
 */
export function swingBody(pose: Pose, m: Motion) {
  const i = m.idle;
  if (!m.sit || i?.act !== "swing") return;
  const a = idleWeight(m);
  const fast = (2 * Math.PI * m.time) / SWING.time;
  addRotation(pose, "spine", 0, 0, Math.sin(fast) * 0.025 * a);
  addRotation(pose, "head", -0.04 * a, Math.sin(m.time * 0.9) * 0.12 * a, -Math.sin(fast) * 0.05 * a);
}
