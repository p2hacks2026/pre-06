import type { IdleAct, Motion } from "../character";
import { addRotation, bendLegs, type Pose, type Rig } from "./motion";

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

/** 居眠り：こっくりで頭が下がっている度合い（0〜1）。最初のこっくりは、ゆっくり始める */
export function dozeNod(t: number): number {
  const c = t % NOD_TIME;
  return c < 2.5 ? smooth(c / 2.5) : 1 - smooth((c - 2.5) / 0.35);
}

export interface IdleResult {
  /** 腰が下がった量・体が浮いた量（メートル） */
  drop: number;
  rise: number;
  /** 体ごと回す向き（ラジアン） */
  yaw: number;
  /** スマホを出している度合い（0〜1） */
  phone: number;
}

/** 待機の動きを、ポーズに足す */
export function poseIdle(pose: Pose, rig: Rig, m: Motion, armDown: number): IdleResult {
  const out: IdleResult = { drop: 0, rise: 0, yaw: 0, phone: 0 };
  const i = m.idle;
  if (!i) return out;
  const a = idleWeight(m);
  if (a <= 0) return out;
  const k = i.t / i.time;
  const s = i.side;
  // 左右どちらの腕・脚を使うか。side が 1 なら右
  const R = s > 0 ? "right" : "left";
  const L = s > 0 ? "left" : "right";
  /** 腕の z（上下）を、右腕なら z、左腕なら -z にして足す */
  const arm = (side: "right" | "left", x: number, z: number, elbow: number, fold = 0) => {
    const sign = side === "right" ? 1 : -1;
    addRotation(pose, `${side}UpperArm`, x, 0, sign * z);
    // elbow はひじを前へ、fold は上へ（頭のほうへ）曲げる
    addRotation(pose, `${side}LowerArm`, 0, sign * elbow, -sign * fold);
  };

  switch (i.act) {
    case "look": {
      // 片側を見る → 反対側を見る → 正面に戻る。アプリがカーソルを見せているあいだ（m.look）は、首は向けない
      if (m.look) break;
      const turn = keys(k, [
        [0.05, 0],
        [0.18, 0.6],
        [0.38, 0.6],
        [0.52, -0.5],
        [0.78, -0.5],
        [0.92, 0],
      ]);
      addRotation(pose, "head", -0.08 * Math.abs(turn) * a, turn * s * a, 0);
      out.yaw = turn * s * 0.25 * a;
      break;
    }
    case "shift": {
      // 片足に体重を乗せかえる。腰が乗せた足のほうへ出て、反対のひざが少し曲がる
      const g = keys(k, [
        [0, 0],
        [0.25, 1],
        [0.75, 1],
        [1, 0],
      ]) * a;
      addRotation(pose, "hips", 0, 0, 0.08 * s * g);
      addRotation(pose, "spine", 0, 0, -0.1 * s * g);
      addRotation(pose, "head", 0, 0, 0.05 * s * g);
      addRotation(pose, "leftUpperLeg", 0, 0, -0.08 * s * g);
      addRotation(pose, "rightUpperLeg", 0, 0, -0.08 * s * g);
      addRotation(pose, `${L}UpperLeg`, -0.2 * g, 0, 0);
      addRotation(pose, `${L}LowerLeg`, 0.4 * g, 0, 0);
      addRotation(pose, `${L}Foot`, 0.15 * g, 0, 0);
      break;
    }
    case "yawn": {
      // 息を吸いながら上を向き、手で口をおさえる → 大きく口を開けたまま → 手を下ろして、ふう
      const g = keys(k, [
        [0, 0],
        [0.22, 1],
        [0.72, 1],
        [0.92, 0],
      ]) * a;
      const sway = Math.sin(i.t * 3) * 0.04 * g;
      arm(R, -1.3 * g, 0.55 * g, 2.35 * g);
      addRotation(pose, "head", -0.32 * g, 0, sway);
      addRotation(pose, "spine", -0.1 * g, 0, 0);
      addRotation(pose, "chest", -0.06 * g, 0, 0);
      // 反対の腕は、少し後ろへ伸ばす
      arm(L, 0.25 * g, -0.12 * g, 0);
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
      // 手を後ろで組んで、片方のつま先でトントン（待ちくたびれた）
      const tap = Math.abs(Math.sin(i.t * Math.PI * 2.2));
      arm("right", 0.45 * a, 0.05 * a, -1 * a);
      arm("left", 0.45 * a, 0.05 * a, -1 * a);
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
      const rub = Math.sin(i.t * 16) * 0.2 * keys(k, [
        [0.25, 0],
        [0.32, 1],
        [0.75, 1],
        [0.8, 0],
      ]) * a;
      arm(R, -0.75 * g, -(armDown + 0.6) * g, 0.2 * g, (1.9 + rub) * g);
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
      arm("right", -0.5 * g, 0.35 * g, (1.2 + swipe) * g);
      arm("left", -0.5 * g, 0.35 * g, 1.2 * g);
      addRotation(pose, "head", 0.42 * g, 0, 0.06 * g);
      addRotation(pose, "spine", 0.06 * g, 0, 0);
      out.phone = g;
      break;
    }
    case "doze": {
      // こっくりこっくり → しゃがみこんで、ひざを抱えて寝る
      const sit = dozeSit(i.t) * a;
      const nod = dozeNod(i.t) * (1 - dozeSit(i.t)) * a;
      addRotation(pose, "head", 0.5 * nod, 0, 0.06 * nod);
      addRotation(pose, "spine", 0.12 * nod, 0, 0);
      out.drop += bendLegs(pose, rig, 0.08 * a * (1 - sit) + 0.95 * sit);
      // ひざを抱える
      arm("right", -1.25 * sit, 0.45 * sit, 1.3 * sit);
      arm("left", -1.25 * sit, 0.45 * sit, 1.3 * sit);
      // 寝息
      const breath = Math.sin(i.t * 1.4) * 0.03 * sit;
      addRotation(pose, "head", 0.45 * sit, 0, 0.1 * sit);
      addRotation(pose, "spine", 0.1 * sit + breath, 0, 0);
      break;
    }
    case "startle": {
      // はっと気づく：前にしていた動き（スマホ・居眠り）からすばやく戻りながら、背すじが伸び、腕が少し開き、ぴょこっと浮く
      if (i.prev) {
        const back = poseIdle(pose, rig, { ...m, idle: { ...i.prev, w: i.prev.w * (1 - smooth(k / 0.4)) } }, armDown);
        out.drop += back.drop;
        out.phone = back.phone;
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
  return out;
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
