import type { IdleAct, Motion } from "../character";
import {
  addRotation,
  FINGER_CHAINS,
  bendLegs,
  liftToe,
  moveFoot,
  plantFeet,
  type Pose,
  type Rig,
  shiftWeight,
  soleOf,
  tiptoe,
} from "./motion";

// 人型の待機の動き（何も指示がないあいだ）。どの動きをいつするかはアプリ（idle.ts）が決め、ここは骨の角度だけを決める。
// 骨の決まりは motion.ts（右腕は T ポーズで -x、z をプラスに回すと下がる。x をマイナスに回すと前へ振れる。
// ひじは右腕が y をプラス、左腕がマイナスに回すと前に曲がる。頭は x をプラスでうつむき、y をプラスで画面の右を向く）。

/** 人型が見せられる待機の動き */
export const HUMANOID_IDLE_ACTS: readonly IdleAct[] = [
  "look",
  "shift",
  "yawn",
  "stretch",
  "neck",
  "toeTap",
  "scratch",
  "phone",
  "doze",
  "startle",
  "swing",
  "wander",
];

/** 座って船をこぐ：頭がゆっくり落ちて、かくんと起きる 1 回の長さ（秒） */
const ROW_TIME = 3.4;
/** 居眠り：こっくりこっくりする時間、しゃがみこむ時間（秒）。そのあとは、しゃがんだまま寝る */
export const DOZE_NOD = 9;
const DOZE_SIT = 1.8;
/** こっくり 1 回の長さ（秒） */
const NOD_TIME = 3;
/** こっくり：傾く側の腕を、上半身の傾きと反対へ戻す角度と、両腕を外へ開く角度（ラジアン）。手が腰のポーチに入らない分だけ */
const DOZE_LEAN_ARM = 0.13;
const DOZE_OPEN_ARM = 0.03;
/** つま先トントン：足を前に出す長さ（脚の長さとの比。NEMU. で約 3 cm）と、つま先を上げる角度（ラジアン） */
const TAP_FORWARD = 0.05;
const TAP_LIFT = 0.32;
/** 手を上げ下げする途中で、ひじを外へ張る角度（ラジアン） */
const ARM_AROUND = 0.2;
/** のび：上げた腕を、真上から外へ開く角度（ラジアン） */
const STRETCH_OPEN = 0.8;
/**
 * 腕の形。並びは arm() と同じ（x・z・elbow・fold・twist、手首の x・y・z。ラジアン）。
 * 手が顔・体・コートにめり込まない角度を、NEMU. のモデルの形から測って決めた。モデルを替えたら、ここを測り直す
 */
export type ArmShape = readonly [number, number, number, number, number, number, number, number];
/** きょろきょろ：手をおでこにかざす */
const SHADE_ARM: ArmShape = [-1.16, -1.46, 1.18, -0.3, 0.6, 0, 0.76, 0.03];
/** あくび：手で口をおさえる */
const YAWN_ARM: ArmShape = [-0.92, -0.17, 1.67, 0.3, 0.65, -0.2, 0.3, 0.18];
/** 頭をかく：手のひらを頭に向けて、指先を頭の横の上のほうに当てる（手首を返して、手の甲が外を向く） */
const SCRATCH_ARM: ArmShape = [0, -2.06, 0.38, 0.93, -0.8, -3.18, 0.68, 0.25];
/** スマホ：両手を胸の前でそろえて、スマホの下半分を左右から持つ */
export const PHONE_ARM: ArmShape = [0.6, -0.69, 1.51, 0.51, 0.84, 0.04, 0.72, -0.07];
/**
 * スマホ：人さし指から小指までの、つけ根・まん中・先の関節を曲げる角度（ラジアン）と、親指を画面の側へ起こす角度（ラジアン）。
 * 4 本の指はスマホの裏（見ている人の側）に添え、親指は画面の上に乗せる。指がスマホに入らない
 * （置く場所と向きは humanoid.ts の PHONE_UP・PHONE_FRONT・PHONE_TILT）
 */
const PHONE_FINGERS = [0.25, 0.3, 0.2] as const;
const PHONE_THUMB = -0.25;
/**
 * つま先トントン：手を腰のうしろで組むまでに通る形。外へ開く → 体のななめ後ろへ引く → 腰のうしろで左右に離して構える → 組む。
 * 手首と指先が体・コートの外を通るように、順に測って決めた
 */
const TAP_PATH: readonly ArmShape[] = [
  [0.28, -0.52, 0, -0.52, -0.08, 0, -0.09, 0.1],
  [0.56, -0.52, 0, -0.79, -0.28, 0, -0.04, 0.26],
  [1.51, -0.63, 0.6, -0.4, 0.76, 0.23, 0.21, -0.08],
  [1.8, -0.84, 0.7, -0.22, 1.08, 0.2, 0.17, -0.13],
];
const ARM_REST: ArmShape = [0, 0, 0, 0, 0, 0, 0, 0];

/**
 * 立って待っているあいだの体重の乗せかえ（人は、左右の足に体重を乗せかえながら立っている）。
 * 決まった周期でゆれると機械のように見えるので、乗せかえる時刻・どちらの足に・どれだけ乗るかを、時間から決まる乱数で毎回変える。
 * 左右だけでなく、前後（足首を中心に体ごと）・骨盤のひねり・骨盤の傾き（体重を乗せた足の側の腰が上がり、反対の腰が下がる）も動かし、
 * 上半身・頭・腕は少し遅れて、骨盤と逆へ傾いてつり合いをとる。乗せかえた直後は、少し行きすぎてから落ち着く（ばねのように）。
 * - SWAY_X：腰を横へ動かす長さ（脚の長さとの比。NEMU. で約 4 cm）
 * - SWAY_FWD：体ごと前後へ傾く角度（足首を中心に。ラジアン）
 * - SWAY_ROLL：骨盤を傾ける角度（ラジアン）。上半身は、それより大きく逆へ傾けて、肩の線を骨盤と逆向きにする
 * - SWAY_TWIST：骨盤をひねる角度（ラジアン）。体重が乗っていない足の側の腰が、少し前へ出る
 * - SWAY_HEEL：体重が乗っていない足の、かかとを浮かす高さ（脚の長さとの比）。気持ち、ほんの少しだけ
 * - SWAY_ARM：立って待っているあいだ、両腕を外へ開く角度（ラジアン）。手が腰のポーチに入らない分だけ
 */
const SWAY_X = 0.06;
const SWAY_FWD = 0.022;
const SWAY_ROLL = 0.07;
const SWAY_TWIST = 0.07;
const SWAY_HEEL = 0.016;
const SWAY_ARM = 0.05;

/** 体重の乗せかえ 1 回分：始める時刻（秒）と、そこへ向かう先 */
interface SwayKey {
  t: number;
  /** どちらの足に乗るか（-1〜1。プラスで体の左の足） */
  side: number;
  /** 前後（-1〜1。プラスで前） */
  fwd: number;
  /** 骨盤のひねり（-1〜1。プラスで体の左を向く） */
  twist: number;
  /** 動きの速さ（ばねの固さ。1 秒あたりのラジアン）。左右・前後・ひねりで少しずつ違う */
  w: [number, number, number];
  /** 前後とひねりが、左右より遅れて動き出す時間（秒） */
  lag: [number, number];
}

/** 決まった順に出る乱数（mulberry32）。同じ時刻なら、いつ見ても同じ動きになる */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const swayRand = seeded(0x4e454d55);
const between = (a: number, b: number) => a + (b - a) * swayRand();
const SWAY_KEYS: SwayKey[] = [{ t: -10, side: 0.7, fwd: 0, twist: 0.3, w: [3, 2.4, 2.8], lag: [0, 0] }];

/** time 秒まで、乗せかえの予定を作っておく */
function planSway(time: number) {
  for (let last = SWAY_KEYS[SWAY_KEYS.length - 1]; last.t <= time + 1; last = SWAY_KEYS[SWAY_KEYS.length - 1]) {
    const r = swayRand();
    let side: number;
    let hold: number;
    if (r < 0.58 || Math.abs(last.side) < 0.2) {
      // 反対の足へ乗せかえる
      side = (last.side > 0 ? -1 : last.side < 0 ? 1 : swayRand() < 0.5 ? -1 : 1) * between(0.55, 1);
      hold = between(2.6, 6.5);
    } else if (r < 0.85) {
      // 同じ足のまま、乗り直す（少し深く、または浅く）
      side = Math.sign(last.side) * between(0.4, 1);
      hold = between(1.4, 3.2);
    } else {
      // 両足に、ほぼ均等に乗る
      side = between(-0.25, 0.25);
      hold = between(1.8, 3.5);
    }
    const fwd = swayRand() < 0.7 ? between(-0.9, 0.9) : last.fwd;
    const twist = Math.max(-1, Math.min(1, 0.6 * side + between(-0.45, 0.45)));
    SWAY_KEYS.push({
      t: last.t + (last === SWAY_KEYS[0] ? 10 + between(0.5, 2) : between(0.85, 1.15) * hold),
      side,
      fwd,
      twist,
      w: [between(2.4, 3.6), between(1.8, 2.8), between(2.2, 3.2)],
      lag: [between(0, 0.5), between(0.05, 0.4)],
    });
  }
}

/** 0 から 1 へ、ばねのように動く（少し行きすぎてから戻る）。tau は動き出してからの時間（秒）、w はばねの固さ */
function spring(tau: number, w: number, damp = 0.72): number {
  if (tau <= 0) return 0;
  const wd = w * Math.sqrt(1 - damp * damp);
  return 1 - Math.exp(-damp * w * tau) * (Math.cos(wd * tau) + ((damp * w) / wd) * Math.sin(wd * tau));
}

/** ゆっくりした、ゆらぎ（-1〜1 くらい）。周期がそろわない波を重ねる */
function wander(time: number, seed: number): number {
  return (
    0.5 * Math.sin(time * 0.37 + seed) +
    0.3 * Math.sin(time * 0.83 + seed * 2.1) +
    0.2 * Math.sin(time * 1.71 + seed * 3.7)
  );
}

export interface Sway {
  /** どちらの足に体重が乗っているか（-1〜1。プラスで体の左の足） */
  side: number;
  /** 前後（-1〜1。プラスで前） */
  fwd: number;
  /** 骨盤のひねり（-1〜1。プラスで体の左を向く） */
  twist: number;
}

/** 時刻 time の体重の乗り方。乗せかえの予定を、それぞれのばねでなめらかにつなぐ */
export function restSway(time: number): Sway {
  planSway(time);
  // 時刻 time より前で、いちばん新しい予定
  let lo = 0;
  let hi = SWAY_KEYS.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (SWAY_KEYS[mid].t <= time) lo = mid;
    else hi = mid - 1;
  }
  // 落ち着くまでに 6 秒あれば足りる。それより前の予定は、着いたものとして扱う
  let from = lo;
  while (from > 0 && time - SWAY_KEYS[from].t < 6) from--;
  const out = { side: SWAY_KEYS[from].side, fwd: SWAY_KEYS[from].fwd, twist: SWAY_KEYS[from].twist };
  for (let n = from + 1; n <= Math.min(lo + 1, SWAY_KEYS.length - 1); n++) {
    const k = SWAY_KEYS[n];
    const p = SWAY_KEYS[n - 1];
    const tau = time - k.t;
    out.side += (k.side - p.side) * spring(tau, k.w[0]);
    out.fwd += (k.fwd - p.fwd) * spring(tau - k.lag[0], k.w[1], 0.85);
    out.twist += (k.twist - p.twist) * spring(tau - k.lag[1], k.w[2]);
  }
  // 止まって見えないよう、ごく小さくゆらぐ（前後は、左右より大きく）
  out.side += 0.12 * wander(time, 0.4);
  out.fwd += 0.35 * wander(time, 2.3);
  out.twist += 0.12 * wander(time, 4.1);
  return out;
}

/** 0〜1 を、動き始めと止まる前がゆっくりになるように曲げる */
function smooth(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

/** 時間 t のときの値を、[時間, 値] の並びからなめらかにつないで出す */
export function keys(t: number, frames: [number, number][]): number {
  if (t <= frames[0][0]) return frames[0][1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i];
    const [t0, v0] = frames[i - 1];
    if (t <= t1) return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
  }
  return frames[frames.length - 1][1];
}

/** 待機の動きの、入りと終わりをなめらかにする重み（0〜1）。ほかの動きが来たら、w で消える */
export function idleWeight(m: Motion): number {
  const i = m.idle;
  if (!i) return 0;
  return i.w * smooth(Math.min(i.t / 0.45, (i.time - i.t) / 0.45));
}

/** 居眠りでしゃがみこんでいる度合い（0〜1） */
export function dozeSit(t: number): number {
  return smooth((t - DOZE_NOD) / DOZE_SIT);
}

/**
 * 居眠りで、両手をひざの上に置いている度合い（0〜1）。はっと気づくときは、前の居眠りから戻るあいだだけ残す。
 * 手の場所は、体（humanoid.ts の reachDoze）が、ひざの場所から決める
 */
export function dozeHands(m: Motion): number {
  const i = m.idle;
  if (!i) return 0;
  if (i.act === "doze") return dozeSit(i.t) * idleWeight(m);
  if (i.act === "startle" && i.prev?.act === "doze") {
    const fade = 1 - smooth(i.t / i.time / 0.4);
    return dozeSit(i.prev.t) * idleWeight({ ...m, idle: { ...i.prev, w: i.prev.w * fade } });
  }
  return 0;
}

/**
 * 居眠り：こっくりで頭が下がっている度合い（0〜1）。最初の 3 秒でゆっくり下がり、
 * あとは下がったまま、ほんの少しだけ上下にゆれる（はっと戻るのではなく、ゆらゆら）
 */
export function dozeNod(t: number): number {
  const base = smooth(t / 3);
  return base * (0.85 + 0.15 * Math.sin((t / NOD_TIME) * Math.PI * 2 - Math.PI / 2));
}

/**
 * 座って居眠り：船をこぐ。頭がゆっくり落ちていき、落ちきるとかくんと起き、また落ちる（0〜1）。
 * 最初の 1 回は、起きているところからゆっくり落ちる
 */
export function rowNod(t: number): number {
  const c = (t % ROW_TIME) / ROW_TIME;
  const fall = smooth(c / 0.8) ** 1.6;
  const jerk = c < 0.8 ? 1 : 1 - smooth((c - 0.8) / 0.07);
  return fall * jerk;
}

/** 腕の z（上下）を、右腕なら z、左腕なら -z にして足す */
export function poseArm(
  pose: Pose,
  side: "right" | "left",
  x: number,
  z: number,
  elbow: number,
  fold = 0,
  twist = 0,
  wrist?: [number, number, number],
) {
  const sign = side === "right" ? 1 : -1;
  // wrist は手首を曲げる（x・y・z の順）
  if (wrist) addRotation(pose, `${side}Hand`, wrist[0], sign * wrist[1], sign * wrist[2]);
  // twist は上腕を軸のまわりにひねる
  addRotation(pose, `${side}UpperArm`, x, sign * twist, sign * z);
  // elbow はひじを前へ、fold は上へ（頭のほうへ）曲げる
  addRotation(pose, `${side}LowerArm`, 0, sign * elbow, -sign * fold);
}

/** 腕を、決めた形（shape）へ w（0〜1）だけ近づける */
export function poseArmTo(pose: Pose, side: "right" | "left", shape: ArmShape, w: number) {
  poseArm(pose, side, shape[0] * w, shape[1] * w, shape[2] * w, shape[3] * w, shape[4] * w, [
    shape[5] * w,
    shape[6] * w,
    shape[7] * w,
  ]);
}

/**
 * 手を上げ下げする途中（w が 0 と 1 のあいだ）は、ひじを外へ amount ラジアン張る。手は腰のポーチのすぐ外に下がっているので、
 * まっすぐ前へ出すとポーチを通り抜ける。外を回して、よける。動き始めてすぐに外へ出て、終わりぎわまで外にいる（0.6 乗して、山を前に寄せる）
 */
export function swingOut(pose: Pose, side: "right" | "left", w: number, amount = ARM_AROUND) {
  const u = Math.min(1, Math.max(0, w));
  addRotation(pose, `${side}UpperArm`, 0, 0, (side === "right" ? -1 : 1) * amount * Math.sin(Math.PI * u ** 0.6));
}

export interface IdleResult {
  /** 腰が下がった量・体が浮いた量（メートル） */
  drop: number;
  rise: number;
  /** 体ごと回す向き（ラジアン） */
  yaw: number;
  /** スマホを出している度合い（0〜1） */
  phone: number;
  /** スマホの画面を親指ですべらせている量（0〜0.06。ふえているあいだ、上へすべらせている） */
  swipe: number;
  /** 腰を横へ動かす長さ（メートル。プラスで体の左へ）。足は元の場所に残してある */
  shift: number;
  /** 体の向きを変えても、足を床の元の場所に残す度合い（0〜1）。足を残すのは、体の向きを決める側（plantFeet） */
  plant: number;
  /** 体を前へずらす長さ（メートル。足首を中心に体ごと前後へ傾いた分）。足は元の場所に残してある */
  slide: number;
}

/**
 * 腰の形（メートル）：骨盤の真ん中から脚のつけ根までの横の長さ（half）、足もとの真ん中から骨盤までの前後の長さ（front）、
 * 腰の骨から脚のつけ根までの高さ（down）
 */
export interface Hip {
  half: number;
  front: number;
  down: number;
}

/** 待機の動きを、ポーズに足す */
export function poseIdle(pose: Pose, rig: Rig, m: Motion, armDown: number, hip: Hip = { half: 0, front: 0, down: 0 }): IdleResult {
  const out: IdleResult = { drop: 0, rise: 0, yaw: 0, phone: 0, swipe: 0, shift: 0, plant: 0, slide: 0 };
  // 体重の乗せかえ。side はどちらの足に乗るか（-1〜1。プラスで体の左）、on はその度合い、wide は腰を動かす長さの倍率、
  // loose は乗っていない足のかかとを浮かす度合い、free は自由にゆれる度合い（待機の動きが乗せる足を決めると、そのぶん減る）
  const sway = restSway(m.time);
  const weight = { side: sway.side, on: smooth(m.rest), wide: 1, loose: 1, free: 1 };
  // 腕が下がったままの度合い（0〜1）。待機の動きが腕を使っているあいだは、体重の乗せかえで腕を振らない
  const hang = { left: 1, right: 1 };
  const finish = () => {
    const { side, on, free } = weight;
    const leg = rig.thigh + rig.shin;
    // 上半身・頭・腕は、骨盤から少し遅れてついてくる（同時に動くと、1 枚の板のように見える）
    const late = (dt: number) => side + (restSway(m.time - dt).side - sway.side) * free;
    // 腰（脚のつけ根の真ん中）を横へ動かす。両脚を同じだけ横へ傾けて、足は床の元の場所に残す
    const hipX = SWAY_X * leg * side * on * weight.wide;
    out.drop += shiftWeight(pose, rig, hipX, 0);
    // 骨盤を傾ける：体重を乗せた足の側の腰が上がり、反対の腰が下がる（z をプラスに回すと、体の左の腰が上がる）。
    // 脚は傾けた分を戻して下へ向け、上がった腰の分だけ体を下げて、乗せた足を床につけたままにする。
    // 脚のつけ根は腰の骨より下にあるので、骨盤を傾けると横へもずれる。その分は体を戻す
    const roll = SWAY_ROLL * side * on * weight.wide;
    addRotation(pose, "hips", 0, 0, roll);
    addRotation(pose, "leftUpperLeg", 0, 0, -roll);
    addRotation(pose, "rightUpperLeg", 0, 0, -roll);
    out.shift = hipX - hip.down * Math.sin(roll);
    const lift = hip.half * Math.sin(Math.abs(roll));
    out.drop += lift;
    // 体重が乗っていない足：下がった腰の分だけ、ひざをゆるめる。体重がほとんど移ったら、つま先を床につけたまま、かかとを少し浮かす。
    // 脚が短くなった分は、横へ少し多めに傾けて、足を元の場所に残す
    const off = smooth((Math.abs(side) - 0.35) / 0.5);
    const sole = soleOf(rig);
    const toe = Math.asin(Math.min(1, (SWAY_HEEL * leg * weight.loose * on * off) / (sole.toe + sole.heel)));
    const knee = 2 * lift + sole.toe * Math.sin(toe);
    if (knee > 1e-5) {
      const loose = side > 0 ? "right" : "left";
      moveFoot(pose, rig, loose, 0, knee, toe);
      const more = Math.asin(Math.min(1, Math.max(-1, hipX / (leg - knee)))) - Math.asin(Math.min(1, Math.max(-1, hipX / leg)));
      addRotation(pose, `${loose}UpperLeg`, 0, 0, -more);
      addRotation(pose, `${loose}Foot`, 0, 0, more);
    }
    // 体重を乗せかえている途中は、両ひざが少しやわらかく曲がる（止まると伸びる）
    const speed = Math.abs(restSway(m.time + 0.05).side - restSway(m.time - 0.05).side) * 10 * free * on;
    out.drop += bendLegs(pose, rig, Math.min(0.07, 0.035 * speed), true);
    // 前後：足首を中心に、体ごと少し前・後ろへ傾く（足の裏は床と平行のまま）
    const fwd = SWAY_FWD * sway.fwd * on * free;
    for (const leg of ["left", "right"] as const) {
      addRotation(pose, `${leg}UpperLeg`, fwd, 0, 0);
      addRotation(pose, `${leg}Foot`, -fwd, 0, 0);
    }
    out.slide = leg * Math.sin(fwd);
    out.drop += leg * (1 - Math.cos(fwd));
    // 骨盤のひねり：体重が乗っていない足の側の腰が、少し前へ出る。足は床の元の場所・向きのまま残す（脚の動きを全部足してから）
    const twist = SWAY_TWIST * sway.twist * on * free;
    addRotation(pose, "hips", 0, twist, 0);
    out.drop += plantFeet(pose, rig, hip.half, hip.front, 0, twist);
    // 上半身は、骨盤と逆へ大きめに傾いて、肩の線が骨盤と逆向きになる（体重を乗せた側の肩が下がる）。頭は、ほぼまっすぐに戻す。
    // ひねりも、胸と頭で戻して、顔は前を向いたまま
    const upper = SWAY_ROLL * on * weight.wide;
    const spineLate = late(0.2);
    const chestLate = late(0.35);
    const headLate = late(0.55);
    addRotation(pose, "spine", 0.8 * fwd, 0, -1.3 * upper * spineLate);
    addRotation(pose, "chest", -0.3 * fwd, -0.55 * twist, -0.4 * upper * chestLate);
    addRotation(pose, "head", -0.3 * fwd, -0.35 * twist, 0.85 * upper * headLate);
    // 腕は、重さで真下に下がったまま（上半身といっしょに傾くと、手が腰のポーチに入る）。少し遅れて、振り子のようについてくる。
    // 下ろした手は腰のポーチのすぐ外にあり、息を吐いて肩が下がったときや、腰が横へ動いたときにポーチに入るので、両腕をほんの少し外へ開いておく
    const tilt = upper * (late(0.15) - 1.3 * late(0.45) - 0.4 * late(0.6));
    addRotation(pose, "leftUpperArm", 0, 0, (-tilt + SWAY_ARM * on) * hang.left);
    addRotation(pose, "rightUpperArm", 0, 0, (-tilt - SWAY_ARM * on) * hang.right);
    return out;
  };
  /** 体重を乗せる足を、待機の動きが決める（to：-1 で体の右、1 で左。g：その度合い） */
  const stand = (to: number, g: number) => {
    weight.side = weight.side * (1 - g) + to * g;
    weight.on = Math.max(weight.on, g);
    weight.free *= 1 - g;
  };
  const i = m.idle;
  if (!i) return finish();
  const a = idleWeight(m);
  if (a <= 0) return finish();
  const k = i.t / i.time;
  const s = i.side;
  // 左右どちらの腕・脚を使うか。side が 1 なら右
  const R = s > 0 ? "right" : "left";
  const L = s > 0 ? "left" : "right";
  const arm = (side: "right" | "left", x: number, z: number, elbow: number, fold = 0, twist = 0) =>
    poseArm(pose, side, x, z, elbow, fold, twist);
  const armTo = (side: "right" | "left", shape: ArmShape, w: number) => poseArmTo(pose, side, shape, w);
  /**
   * 腕を、形の並び（path）に沿って w（0〜1）だけ進める。0 は下ろした形、1 は最後の形。
   * 並べた形をなめらかな曲線（Catmull-Rom）でつなぐので、途中の形で止まらない
   */
  const armAlong = (side: "right" | "left", path: readonly ArmShape[], w: number) => {
    const at = (n: number) => (n <= 0 ? ARM_REST : path[Math.min(path.length, n) - 1]);
    const u = Math.min(1, Math.max(0, w)) * path.length;
    const n = Math.min(path.length - 1, Math.floor(u));
    const f = u - n;
    const [p0, p1, p2, p3] = [at(n - 1), at(n), at(n + 1), at(n + 2)];
    const shape = p1.map((b, j) => {
      const [a, c, d] = [p0[j], p2[j], p3[j]];
      return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f);
    });
    armTo(side, shape as unknown as ArmShape, 1);
  };
  /**
   * 手を上げ下げするときに呼ぶ。w は腕を動かしている度合い（0 で下ろしたまま、1 で動かし終わった形）。
   * 途中はひじを外へ張って回す（swingOut）。腕を使っているあいだは、体重の乗せかえで腕を振らない
   */
  const around = (side: "right" | "left", w: number, amount = ARM_AROUND) => {
    swingOut(pose, side, w, amount);
    hang[side] = Math.min(hang[side], 1 - Math.min(1, Math.max(0, w)));
  };

  switch (i.act) {
    case "look": {
      // 片側を見る → 反対側を見る → 正面に戻る。頭だけでなく、腰・背骨・胸をひねって上半身ごと向け、
      // 見る側へ少し体重を乗せる。最初に見る側では、片手をおでこにかざして遠くを見る。
      // アプリがカーソルを見せているあいだ（m.look）は、その度合い（weight）だけ首を向けない（体は向けたまま）
      const turn = keys(k, [
        [0.05, 0],
        [0.18, 1],
        [0.38, 1],
        [0.52, -0.85],
        [0.78, -0.85],
        [0.92, 0],
      ]) * s * a;
      // 首は、体が反対側へ向き直るときに少しだけ遅れてついていく（前に見ていた側に少し残る）
      const headTurn = keys(k, [
        [0.05, 0],
        [0.18, 1],
        [0.48, 1],
        [0.62, -0.85],
        [0.78, -0.85],
        [0.92, 0],
      ]) * s * a;
      // 近くのカーソルを見ているあいだ（m.look.weight）は、そのぶん首を任せる
      const free = 1 - (m.look ? (m.look.weight ?? 1) : 0);
      if (free > 0) addRotation(pose, "head", -0.08 * Math.abs(headTurn) * free, 0.4 * headTurn * free, 0);
      addRotation(pose, "hips", 0, 0.12 * turn, 0);
      addRotation(pose, "spine", 0, 0.22 * turn, -0.05 * turn);
      addRotation(pose, "chest", 0, 0.15 * turn, 0);
      out.yaw = 0.3 * turn;
      // 上半身をひねっても、足は床につけたまま（床の上で回さない）
      out.plant = a;
      // 体をひねると、肩が前後に動く。腕は重さで遅れてついてくる：前へ出る肩の腕は、後ろへ引かれる。
      // 後ろへ引く肩の腕は、手が腰の横に残る分だけ前へ振れる（それより前へ振ると、手が腰のポーチに入る）
      const swing = (side: "right" | "left", w: number) => {
        const front = (side === "right" ? 1 : -1) * turn; // この腕の肩が前へ出ている度合い
        const x = (front > 0 ? 0.25 : 0.1) * front;
        // 外へも少し開く。向きを変える途中（turn が 0 を通るとき）も、手が腰のポーチに触れない分だけ開いたままにする
        const open = 0.03 * a + 0.06 * Math.abs(turn);
        addRotation(pose, `${side}UpperArm`, x * w, 0, (side === "right" ? -1 : 1) * open * w);
      };
      // 見る側の足に体重を乗せる（プラスの turn で、体の左を見る）
      stand(Math.sign(turn), Math.abs(turn));
      // 最初に見る側：その側の手をおでこにかざす
      const shade = keys(k, [
        [0.1, 0],
        [0.2, 1],
        [0.36, 1],
        [0.48, 0],
      ]) * a;
      swing(L, 1 - shade);
      swing(R, 1);
      // 見る側の腕を使う（反対の腕だと、カメラから見て大きなそでが顔を隠す）。手のひらを、目の上のおでこの少し前で止める
      armTo(L, SHADE_ARM, shade);
      around(L, shade);
      break;
    }
    case "shift": {
      // 片足に、いつもより大きく体重を乗せる。腰が乗せた足のほうへ出て骨盤が傾き、反対のひざがゆるむ。
      // 乗るときは少し行きすぎてから落ち着き、乗っているあいだも小さく乗り直す。前後とひねりの自由なゆれは止めない
      const g =
        Math.max(0, spring(i.t - 0.1, 3.4) - spring(i.t - (i.time - 1.3), 3.6) + 0.12 * Math.sin(i.t * 2.3) * keys(k, [
          [0.3, 0],
          [0.4, 1],
          [0.6, 1],
          [0.7, 0],
        ])) * a;
      weight.side = weight.side * (1 - Math.min(1, g)) + s * g;
      weight.on = Math.max(weight.on, Math.min(1, g));
      weight.wide = 1 + 0.5 * g;
      weight.loose = 1 + 1.2 * g;
      // 骨盤も、乗せた足と反対の腰を前へ出す向きへひねる
      sway.twist = sway.twist * (1 - Math.min(1, g)) + 0.8 * s * g;
      break;
    }
    case "yawn": {
      // 人のあくび（参考：Wikipedia「Yawn」、Frontiers in Evolutionary Neuroscience 2011）：
      // ゆっくり息を吸いながら口が開いていく → いちばん開いたところで少し止まり、肩・胸・首がのびて目を閉じる → 速く息を吐いて力が抜ける。
      // 手で口をおさえるときは、ひじを下に向けて体の近くに置いたまま、前腕だけを立てて手を口へ持っていく
      const inhale = keys(k, [
        [0, 0],
        [0.45, 1],
        [0.66, 1],
        [0.8, 0],
      ]) * a;
      const hand = keys(k, [
        [0.12, 0],
        [0.32, 1],
        [0.72, 1],
        [0.9, 0],
      ]) * a;
      const tremble = Math.sin(i.t * 14) * 0.015 * keys(k, [
        [0.45, 0],
        [0.5, 1],
        [0.62, 1],
        [0.66, 0],
      ]) * a;
      // 口をおさえる手：ひじを肩より下に置いたまま前腕を立て、手首を曲げて、指を口の前にななめにかぶせる
      armTo(R, YAWN_ARM, hand);
      around(R, hand);
      // 息を吸うと、肩が上がり、胸が張って、頭が少し後ろへ倒れる
      addRotation(pose, "rightShoulder", 0, 0, -0.12 * inhale);
      addRotation(pose, "leftShoulder", 0, 0, 0.12 * inhale);
      addRotation(pose, "chest", -0.08 * inhale, 0, 0);
      addRotation(pose, "spine", -0.05 * inhale, 0, 0);
      addRotation(pose, "head", -0.3 * inhale + tremble, 0, 0.06 * s * inhale);
      // 反対の腕は、いちばん開いたところで、こぶしを下へぐっと伸ばす（あくびといっしょに出るのび）
      arm(L, 0.12 * inhale, 0, 0);
      break;
    }
    case "stretch": {
      // 両手を上げて背伸び。いちばん伸びたところで、つま先立ちになって左右に少しゆれる
      const g = keys(k, [
        [0, 0],
        [0.3, 1],
        [0.75, 1],
        [1, 0],
      ]) * a;
      // 腕は前から上へ振り上げる（横から上げると、コートの袖が大きく広がる）。
      // 上げた腕は Y の字に開く（まっすぐ上に上げると、袖がフードの耳と髪に入る）
      for (const side of ["right", "left"] as const) {
        arm(side, -2.8 * g, (Math.PI / 2 - STRETCH_OPEN - armDown) * g, 0.1 * g);
        around(side, g);
      }
      const top = keys(k, [
        [0.3, 0],
        [0.42, 1],
        [0.68, 1],
        [0.78, 0],
      ]) * a;
      addRotation(pose, "spine", -0.12 * g, 0, Math.sin(i.t * 2.6) * 0.08 * top);
      addRotation(pose, "head", -0.18 * g, 0, 0);
      // つま先の先は床につけたまま、かかとを上げた分だけ体が浮く
      out.rise += tiptoe(pose, rig, 0.35 * top);
      // 両足でつま先立ちになるので、体重は真ん中に戻す
      weight.on *= 1 - g;
      break;
    }
    case "neck": {
      // 首をぐるっと回す（目は半分閉じる）
      const phase = keys(k, [
        [0.1, 0],
        [0.9, Math.PI * 2],
      ]) * s;
      addRotation(pose, "head", 0.22 * Math.sin(phase) * a + 0.05 * a, 0, 0.22 * Math.sin(phase + Math.PI / 2) * a * Math.min(1, Math.abs(phase)));
      break;
    }
    case "toeTap": {
      // 手を腰のうしろで組んで、片方のつま先でトントン（待ちくたびれた）
      const tap = Math.abs(Math.sin(i.t * Math.PI * 2.2));
      const g = keys(k, [
        [0, 0],
        [0.24, 1],
        [0.8, 1],
        [1, 0],
      ]) * a;
      // 手は、体の横から外を回って、腰のうしろへ行く（まっすぐ動かすと、手が腰のポーチと体を通り抜ける）
      for (const side of ["right", "left"] as const) {
        armAlong(side, TAP_PATH, g);
        around(side, g / 0.5, 0);
      }
      // トントンする足には体重を乗せない（反対の足で立つ）。その足は少し前に出し、かかとを床につけたまま、つま先だけ上げ下げする。
      // 先にかかとを床に下ろしてから、トントンを始める（かかとを浮かす動きと重なると、足が床から浮く）
      const go = smooth((a - 0.35) / 0.65);
      stand(s, a);
      weight.loose *= 1 - smooth(a / 0.35);
      liftToe(pose, rig, R, TAP_FORWARD * (rig.thigh + rig.shin) * go, TAP_LIFT * tap * go);
      addRotation(pose, "spine", 0, 0, Math.sin(i.t * 1.6) * 0.04 * a);
      addRotation(pose, "head", 0.05 * a, 0, -Math.sin(i.t * 1.6) * 0.05 * a);
      break;
    }
    case "scratch": {
      // 片手を頭へ持っていき、ぽりぽりかく
      const g = keys(k, [
        [0, 0],
        [0.25, 1],
        [0.8, 1],
        [1, 0],
      ]) * a;
      const rub = Math.sin(i.t * 16) * 0.13 * keys(k, [
        [0.25, 0],
        [0.32, 1],
        [0.75, 1],
        [0.8, 0],
      ]) * a;
      // ひじを横に張って、指先を頭の横の上のほうに当てる。
      // かくときは、前腕を前後に小さく振る（指先が頭の表面に沿って動く）
      armTo(R, SCRATCH_ARM, g);
      arm(R, 0, 0, rub * g);
      around(R, g);
      addRotation(pose, "head", 0.06 * g, 0, -0.12 * s * g);
      break;
    }
    case "phone": {
      // スマホを両手で持って、のぞきこむ。親指でときどきスクロール
      const g = keys(k, [
        [0, 0],
        [0.08, 1],
        [0.94, 1],
        [1, 0],
      ]) * a;
      const swipe = Math.max(0, Math.sin(i.t * 7)) * (Math.sin(i.t * 0.9) > 0.3 ? 1 : 0) * 0.06 * g;
      // ひじを曲げて、両手を胸の前でそろえる（スマホの下半分を、左右から持つ）。
      // 腕が短いので、ひじを体の横につけたまま前腕を立てる
      for (const side of ["right", "left"] as const) {
        armTo(side, PHONE_ARM, g);
        around(side, g);
        const sign = side === "left" ? 1 : -1;
        addRotation(pose, `${side}ThumbMetacarpal`, 0, sign * PHONE_THUMB * g, 0);
        for (const chain of FINGER_CHAINS.slice(1)) {
          chain.forEach((name, j) => addRotation(pose, `${side}${name}`, 0, 0, -sign * PHONE_FINGERS[j] * g));
        }
      }
      arm("right", 0, 0, swipe * g);
      addRotation(pose, "head", 0.42 * g, 0, 0.06 * g);
      addRotation(pose, "spine", 0.06 * g, 0, 0);
      out.phone = g;
      out.swipe = swipe;
      break;
    }
    case "doze": {
      // こっくりこっくり → しゃがみこんで、ひざに手を置き、背中を丸めて寝る
      // 腰かけているときは、船をこいで（かくんと起きるのをくり返す）から、背中を丸めて寝る（しゃがまない。脚は sit-pose.ts が決める）
      const seated = m.sit?.k ?? 0;
      const sit = dozeSit(i.t) * a;
      const nod = (dozeNod(i.t) * (1 - seated) + rowNod(i.t) * seated) * (1 - dozeSit(i.t)) * a;
      // 頭が落ちるのといっしょに、上半身も前と横へ少し傾く
      // 足は床につけたまま（腰は傾けない）。傾く向きは変えず、下がった頭が少しだけ上下にゆれる
      addRotation(pose, "head", 0.4 * nod, 0, 0.06 * s * nod);
      addRotation(pose, "spine", 0.14 * nod, 0, 0.07 * s * nod);
      addRotation(pose, "chest", 0.08 * nod, 0, 0.04 * s * nod);
      // 傾く側の腕は、重さで真下に下がったまま（上半身といっしょに傾くと、手が腰のポーチに入る）。両腕とも、ほんの少し外へ開く
      for (const side of ["right", "left"] as const) {
        const sign = side === "right" ? 1 : -1;
        const plumb = sign * s > 0 ? DOZE_LEAN_ARM : 0;
        addRotation(pose, `${side}UpperArm`, -0.06 * nod, 0, -(plumb * s + DOZE_OPEN_ARM * sign) * nod);
      }
      // ひざを曲げても、足の裏は床につけたまま（つま先が床に沈まない）
      out.drop += bendLegs(pose, rig, 0.08 * a * (1 - sit) + 0.95 * sit, true);
      // ひざを曲げているあいだは、かかとを浮かさない（両足とも、足の裏を床につけておく）。しゃがんだら、体重は真ん中に戻す
      weight.loose *= 1 - a;
      weight.on *= 1 - sit;
      // 両手は、ひざの上に置く（体が、ひざの場所から腕の角度を決める：dozeHands）。体重の乗せかえで腕を振らない
      hang.left *= 1 - sit;
      hang.right *= 1 - sit;
      // 寝息
      const breath = Math.sin(i.t * 1.4) * 0.03 * sit;
      // 背中を丸めて、ひざの上にかぶさる（腕が短いので、こうしないと手がひざに届かない）
      addRotation(pose, "head", 0.05 * sit, 0, 0.1 * s * sit); // 寝顔が見えるよう、頭は背中ほど倒さない
      addRotation(pose, "spine", 0.3 * sit + breath, 0, 0);
      addRotation(pose, "chest", 0.2 * sit, 0, 0);
      break;
    }
    case "swing":
      // 足ぶらぶらは、腰かけた脚で見せる（sit-pose.ts）
      break;
    case "wander":
      // 全身を、撮った動きに置きかえる（wander-pose.ts。humanoid.ts で、ここで作った形のあとに重ねる）
      break;
    case "startle": {
      // はっと気づく：前にしていた動き（スマホ・居眠り）からすばやく戻りながら、背すじが伸び、腕が少し開き、ぴょこっと浮く
      if (i.prev) {
        const fade = 1 - smooth(k / 0.4);
        // 体重の乗せかえは、ここで 1 回だけ足す（前の動きの分は rest を 0 にして止める）
        const back = poseIdle(pose, rig, { ...m, rest: 0, idle: { ...i.prev, w: i.prev.w * fade } }, armDown, hip);
        out.drop += back.drop;
        out.phone = back.phone;
        out.swipe = back.swipe;
        if (i.prev.act === "doze") weight.on *= 1 - dozeSit(i.prev.t) * fade;
      }
      const g = keys(k, [
        [0, 0],
        [0.3, 1],
        [0.6, 1],
        [1, 0],
      ]) * i.w;
      arm("right", 0, -0.35 * g, 0.3 * g);
      arm("left", 0, -0.35 * g, 0.3 * g);
      addRotation(pose, "head", -0.12 * g, 0, 0);
      addRotation(pose, "spine", -0.06 * g, 0, 0);
      out.rise += 0.05 * Math.sin(Math.min(1, Math.max(0, (k - 0.2) / 0.4)) * Math.PI) * i.w;
      break;
    }
  }
  return finish();
}

/**
 * 待機の動きのときの顔。expression は NEMU. のモデルに足してある表情の名前（yawn・sleepy・drowsy・squeeze・laugh）か
 * VRM の決まった表情（surprised）。closed は目を閉じている度合い（0〜1）。しゃべって表情を変えているあいだは何もしない
 */
export function idleFace(m: Motion): { expression: string | null; closed: number } {
  const none = { expression: null, closed: 0 };
  // 腰かけていて、タスクが来て、はっと顔を上げた
  if (m.sit && m.sit.alert > 0.3 && m.emotion === "neutral") return { expression: "surprised", closed: 0 };
  const i = m.idle;
  if (!i || m.emotion !== "neutral" || i.w < 0.5) return none;
  const k = i.t / i.time;
  switch (i.act) {
    case "yawn":
      if (k > 0.2 && k < 0.74) return { expression: "yawn", closed: 0 };
      if (k >= 0.74 && k < 0.95) return { expression: "sleepy", closed: 0 };
      return none;
    case "stretch":
      return k > 0.32 && k < 0.74 ? { expression: "squeeze", closed: 1 } : none;
    case "neck":
      return k > 0.1 && k < 0.9 ? { expression: "sleepy", closed: 0.5 } : none;
    case "phone":
      // SNS を見て、ふっと笑う
      return k > 0.55 && k < 0.63 ? { expression: "laugh", closed: 0 } : none;
    case "doze": {
      if (dozeSit(i.t) > 0.3 || dozeNod(i.t) > 0.3) return { expression: null, closed: 1 };
      return { expression: "drowsy", closed: 0.5 };
    }
    case "startle":
      return { expression: "surprised", closed: 0 };
    default:
      return none;
  }
}
