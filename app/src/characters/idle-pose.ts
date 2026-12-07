import type { IdleAct, Motion } from "../character";
import { addRotation, bendLegs, type Pose, type Rig, shiftWeight } from "./motion";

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
];

/** 居眠り：こっくりこっくりする時間、しゃがみこむ時間（秒）。そのあとは、しゃがんだまま寝る */
export const DOZE_NOD = 9;
const DOZE_SIT = 1.8;
/** こっくり 1 回の長さ（秒） */
const NOD_TIME = 3;

/**
 * 立って待っているあいだの体重の乗せかえ（人は、左右の足に交互に体重を乗せかえながら立っている）。
 * 床を底辺、両脚を辺とした形の頂点（腰）を、床と平行に左右へ動かす。両足は床につけたまま。
 * - SWAY_TIME：片方の足に乗り、反対の足に乗って、戻ってくるまでの長さ（秒）
 * - SWAY_X：腰を横へ動かす長さ（脚の長さとの比。NEMU. で約 4 cm）
 * - SWAY_HEEL：体重が乗っていない足の、かかとを浮かす高さ（脚の長さとの比。NEMU. で約 1.5 cm）。気持ち、ほんの少しだけ
 * - SWAY_LEAN：上半身が、体重を乗せた側（外側）へ傾く角度（ラジアン）。ほんの少しだけ
 */
const SWAY_TIME = 7;
const SWAY_X = 0.065;
const SWAY_HEEL = 0.024;
const SWAY_LEAN = 0.025;

/** どちらの足に体重が乗っているか（-1〜1。プラスで体の左の足）。片方の足にしばらく乗ってから、反対の足へゆっくり移る */
export function weightSide(time: number): number {
  return Math.tanh(2 * Math.sin((time * Math.PI * 2) / SWAY_TIME)) / Math.tanh(2);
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
 * 居眠り：こっくりで頭が下がっている度合い（0〜1）。最初の 3 秒でゆっくり下がり、
 * あとは下がったまま、ほんの少しだけ上下にゆれる（はっと戻るのではなく、ゆらゆら）
 */
export function dozeNod(t: number): number {
  const base = smooth(t / 3);
  return base * (0.85 + 0.15 * Math.sin((t / NOD_TIME) * Math.PI * 2 - Math.PI / 2));
}

export interface IdleResult {
  /** 腰が下がった量・体が浮いた量（メートル） */
  drop: number;
  rise: number;
  /** 体ごと回す向き（ラジアン） */
  yaw: number;
  /** スマホを出している度合い（0〜1） */
  phone: number;
  /** 腰を横へ動かす長さ（メートル。プラスで体の左へ）。足は元の場所に残してある */
  shift: number;
  /** 体の向きを変えても、足を床の元の場所に残す度合い（0〜1）。足を残すのは、体の向きを決める側（plantFeet） */
  plant: number;
}

/** 待機の動きを、ポーズに足す */
export function poseIdle(pose: Pose, rig: Rig, m: Motion, armDown: number): IdleResult {
  const out: IdleResult = { drop: 0, rise: 0, yaw: 0, phone: 0, shift: 0, plant: 0 };
  // 体重の乗せかえ。side はどちらの足に乗るか（-1〜1。プラスで体の左）、on はその度合い、wide は腰を動かす長さの倍率、
  // loose は乗っていない足のかかとを浮かす度合い。待機の動きによっては、乗せる足を決めたり、やめたりする
  const weight = { side: weightSide(m.time), on: smooth(m.rest), wide: 1, loose: 1 };
  const finish = () => {
    const { side, on } = weight;
    out.shift = SWAY_X * (rig.thigh + rig.shin) * side * on * weight.wide;
    // かかとを浮かすのは、体重がほとんど移ってから
    const off = smooth((Math.abs(side) - 0.35) / 0.5);
    out.drop += shiftWeight(pose, rig, out.shift, SWAY_HEEL * (rig.thigh + rig.shin) * weight.loose * on * off);
    // 上半身は、体重を乗せた側（外側）へ、ほんの少しだけ傾く（z をマイナスに回すと、体の上のほうが体の左へ傾く）
    addRotation(pose, "spine", 0, 0, -SWAY_LEAN * 0.6 * side * on);
    addRotation(pose, "chest", 0, 0, -SWAY_LEAN * 0.4 * side * on);
    return out;
  };
  /** 体重を乗せる足を、待機の動きが決める（to：-1 で体の右、1 で左。g：その度合い） */
  const stand = (to: number, g: number) => {
    weight.side = weight.side * (1 - g) + to * g;
    weight.on = Math.max(weight.on, g);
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
  /** 腕の z（上下）を、右腕なら z、左腕なら -z にして足す */
  const arm = (
    side: "right" | "left",
    x: number,
    z: number,
    elbow: number,
    fold = 0,
    twist = 0,
    wrist?: [number, number, number],
  ) => {
    const sign = side === "right" ? 1 : -1;
    // wrist は手首を曲げる（x・y・z の順）
    if (wrist) addRotation(pose, `${side}Hand`, wrist[0], sign * wrist[1], sign * wrist[2]);
    // twist は上腕を軸のまわりにひねる
    addRotation(pose, `${side}UpperArm`, x, sign * twist, sign * z);
    // elbow はひじを前へ、fold は上へ（頭のほうへ）曲げる
    addRotation(pose, `${side}LowerArm`, 0, sign * elbow, -sign * fold);
  };

  switch (i.act) {
    case "look": {
      // 片側を見る → 反対側を見る → 正面に戻る。頭だけでなく、腰・背骨・胸をひねって上半身ごと向け、
      // 見る側へ少し体重を乗せる。最初に見る側では、片手をおでこにかざして遠くを見る。
      // アプリがカーソルを見せているあいだ（m.look）は、首は向けない（体は向けたまま）
      const turn = keys(k, [
        [0.05, 0],
        [0.18, 1],
        [0.38, 1],
        [0.52, -0.85],
        [0.78, -0.85],
        [0.92, 0],
      ]) * s * a;
      if (!m.look) addRotation(pose, "head", -0.08 * Math.abs(turn), 0.4 * turn, 0);
      addRotation(pose, "hips", 0, 0.12 * turn, 0);
      addRotation(pose, "spine", 0, 0.22 * turn, -0.05 * turn);
      addRotation(pose, "chest", 0, 0.15 * turn, 0);
      out.yaw = 0.3 * turn;
      // 上半身をひねっても、足は床につけたまま（床の上で回さない）
      out.plant = a;
      // 体をひねった分、腕は少し遅れて振れる（前に出る腕と後ろに引く腕）
      const swing = (side: "right" | "left", w: number) =>
        addRotation(pose, `${side}UpperArm`, 0.25 * turn * w, 0, (side === "right" ? -1 : 1) * 0.08 * Math.abs(turn) * w);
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
      // 見る側の腕を使う（反対の腕だと、カメラから見て大きなそでが顔を隠す）。手のひらを、目の上のおでこの少し前で止める。
      // 手が顔から 2 cm 以上離れる角度を、モデルの頭の形から測って決めた
      arm(L, -0.7 * shade, -1.32 * shade, 1.63 * shade, 0.42 * shade, 0.49 * shade, [0.36 * shade, 0.4 * shade, 0.12 * shade]);
      break;
    }
    case "shift": {
      // 片足に、いつもより大きく体重を乗せる。腰が乗せた足のほうへ出て、反対のひざがゆるむ
      const g = keys(k, [
        [0, 0],
        [0.25, 1],
        [0.75, 1],
        [1, 0],
      ]) * a;
      stand(s, g);
      weight.wide = 1 + 0.5 * g;
      weight.loose = 1 + 0.6 * g;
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
      // 口をおさえる手：ひじを肩より下に置いたまま前腕を立て、手首を曲げて、指を口の前にななめにかぶせる。
      // 正面から見て、指が口にかぶさり、そで口が目を隠さず、手が顔から 2 cm 以上離れる角度を、モデルの頭の形から測って決めた
      arm(R, -1.1 * hand, 0.2 * hand, 2.18 * hand, 0, 0.04 * hand, [0.17 * hand, 0, 0.63 * hand]);
      // 息を吸うと、肩が上がり、胸が張って、頭が少し後ろへ倒れる
      addRotation(pose, "rightShoulder", 0, 0, -0.12 * inhale);
      addRotation(pose, "leftShoulder", 0, 0, 0.12 * inhale);
      addRotation(pose, "chest", -0.08 * inhale, 0, 0);
      addRotation(pose, "spine", -0.05 * inhale, 0, 0);
      addRotation(pose, "head", -0.3 * inhale + tremble, 0, 0.06 * s * inhale);
      // 反対の腕は、いちばん開いたところで、こぶしを下へぐっと伸ばす（あくびといっしょに出るのび）
      arm(L, 0.12 * inhale, 0.1 * inhale, 0);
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
      // 腕は前から上へ振り上げる（横から上げると、コートの袖が大きく広がる）
      arm("right", -2.95 * g, (Math.PI / 2 - 0.35 - armDown) * g, 0.15 * g);
      arm("left", -2.95 * g, (Math.PI / 2 - 0.35 - armDown) * g, 0.15 * g);
      const top = keys(k, [
        [0.3, 0],
        [0.42, 1],
        [0.68, 1],
        [0.78, 0],
      ]) * a;
      addRotation(pose, "spine", -0.12 * g, 0, Math.sin(i.t * 2.6) * 0.08 * top);
      addRotation(pose, "head", -0.18 * g, 0, 0);
      addRotation(pose, "leftFoot", 0.35 * top, 0, 0);
      addRotation(pose, "rightFoot", 0.35 * top, 0, 0);
      out.rise += 0.035 * top;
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
      // 手を腰のうしろに回して、片方のつま先でトントン（待ちくたびれた）
      const tap = Math.abs(Math.sin(i.t * Math.PI * 2.2));
      // 上腕を内へひねって後ろへ引き、ひじを曲げて、手を腰のうしろに回す
      arm("right", 0.5 * a, 0.05 * a, 1.3 * a, 0, 1.5 * a);
      arm("left", 0.5 * a, 0.05 * a, 1.3 * a, 0, 1.5 * a);
      // トントンする足には体重を乗せない（反対の足で立つ）。その脚の形は、ここで決める
      stand(s, a);
      weight.loose *= 1 - a;
      addRotation(pose, `${R}UpperLeg`, -0.12 * a, 0, 0);
      addRotation(pose, `${R}LowerLeg`, 0.2 * a, 0, 0);
      addRotation(pose, `${R}Foot`, (0.15 - 0.5 * tap) * a, 0, 0);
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
      // ひじを横に張って、指先を頭の横の上のほうに当てる（頭にめり込まない角度を、モデルの頭の形から測って決めた）。
      // かくときは、前腕を前後に小さく振る（指先が頭の表面に沿って動く）
      arm(R, -0.2 * g, -1.55 * g, (0.45 + rub) * g, 1.42 * g, 0.28 * g);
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
      // 先に腕を前へ出してから、内へ寄せる（前腕が体の横にめり込まないように）
      arm("right", -0.5 * g, 0.35 * g * g * g, (1.2 + swipe) * g);
      arm("left", -0.5 * g, 0.35 * g * g * g, 1.2 * g);
      addRotation(pose, "head", 0.42 * g, 0, 0.06 * g);
      addRotation(pose, "spine", 0.06 * g, 0, 0);
      out.phone = g;
      break;
    }
    case "doze": {
      // こっくりこっくり → しゃがみこんで、ひざに手を置き、背中を丸めて寝る
      const sit = dozeSit(i.t) * a;
      const nod = dozeNod(i.t) * (1 - dozeSit(i.t)) * a;
      // 頭が落ちるのといっしょに、上半身も前と横へ少し傾く
      // 足は床につけたまま（腰は傾けない）。傾く向きは変えず、下がった頭が少しだけ上下にゆれる
      addRotation(pose, "head", 0.4 * nod, 0, 0.06 * s * nod);
      addRotation(pose, "spine", 0.14 * nod, 0, 0.07 * s * nod);
      addRotation(pose, "chest", 0.08 * nod, 0, 0.04 * s * nod);
      out.drop += bendLegs(pose, rig, 0.08 * a * (1 - sit) + 0.95 * sit);
      // しゃがんだら、体重は真ん中に戻す
      weight.on *= 1 - sit;
      // 両手をひざの上に置く（ひざにめり込まない角度を、モデルの骨から測って決めた）
      // 先に腕を前へ出してから、内へ寄せる（前腕が体の横にめり込まないように）
      const inward = 0.62 * sit * sit * sit;
      arm("right", -1.14 * sit, inward, 0.22 * sit, 0.59 * sit, 0.08 * sit);
      arm("left", -1.14 * sit, inward, 0.22 * sit, 0.59 * sit, 0.08 * sit);
      // 寝息
      const breath = Math.sin(i.t * 1.4) * 0.03 * sit;
      // 背中を丸めて、ひざの上にかぶさる（腕が短いので、こうしないと手がひざに届かない）
      addRotation(pose, "head", 0.05 * sit, 0, 0.1 * s * sit); // 寝顔が見えるよう、頭は背中ほど倒さない
      addRotation(pose, "spine", 0.3 * sit + breath, 0, 0);
      addRotation(pose, "chest", 0.2 * sit, 0, 0);
      break;
    }
    case "startle": {
      // はっと気づく：前にしていた動き（スマホ・居眠り）からすばやく戻りながら、背すじが伸び、腕が少し開き、ぴょこっと浮く
      if (i.prev) {
        const fade = 1 - smooth(k / 0.4);
        // 体重の乗せかえは、ここで 1 回だけ足す（前の動きの分は rest を 0 にして止める）
        const back = poseIdle(pose, rig, { ...m, rest: 0, idle: { ...i.prev, w: i.prev.w * fade } }, armDown);
        out.drop += back.drop;
        out.phone = back.phone;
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
 * 待機の動きのときの顔。expression は NEMU. のモデルに足してある表情の名前（yawn・sleepy・drowsy・squeeze・pout・laugh）か
 * VRM の決まった表情（surprised）。closed は目を閉じている度合い（0〜1）。しゃべって表情を変えているあいだは何もしない
 */
export function idleFace(m: Motion): { expression: string | null; closed: number } {
  const none = { expression: null, closed: 0 };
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
    case "toeTap":
      return k > 0.1 && k < 0.9 ? { expression: "pout", closed: 0 } : none;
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
      // 眠い時間帯は、ときどき半目になる
      return i.sleepy > 0.8 && Math.sin(m.time * 0.37) > 0.6 ? { expression: "sleepy", closed: 0.5 } : none;
  }
}
