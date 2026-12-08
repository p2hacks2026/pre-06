import type { Climb, ClimbStyle } from "../character";
import { BakedClip, type ClipData } from "./baked-clip";
import hangData from "./clips/climb-hang.json";
import ledgeData from "./clips/climb-ledge.json";
import stepData from "./clips/climb-step.json";
import { bendLegs, type Pose, type Rig } from "./motion";

// よじ上る（climbTo）の形。Mixamo の動きを体の骨に付けかえて流し、腰の高さだけを、上る段の高さに合わせて直す。
// 3 つの形は、高さ（背の高さとの比）でアプリ（actor.ts の climbStyle）が選ぶ。
// Mixamo の FBX そのものは Adobe の決まりで配れないので、骨の角度と腰の高さだけを取り出した JSON（clips/）を入れてある。
// 作り方は tools/mixamo-json/convert.mjs

/**
 * 形ごとの Mixamo の動きと、その動きの中で上っている段の高さ（top。Mixamo の長さ = cm）。
 * pre は立った形から動きの最初の形へ移る時間、post は動きの最後の形から上に立つ形へ移る時間（秒）。
 * fit：scale は腰の上下を段の高さの割合で縮める・伸ばす（足が床から始まる動き）、shift はずらすだけ（ぶら下がってから上る動き）
 */
const SPECS: Record<ClimbStyle, { data: ClipData; pre: number; post: number; top: number; fit: "scale" | "shift" }> = {
  // 箱に片足をかけ、手をついて上がる（Climbing「Starting To Climb Onto A Box」）。上がりきる前で終わるので、post で立つ
  step: { data: stepData as ClipData, pre: 0.3, post: 0.9, top: 84, fit: "scale" },
  // 立ったまま手をかけ、壁に足をついて上がり、しゃがんだ形で終わる（Climbing「Pulling Up To A Ledge」）
  ledge: { data: ledgeData as ClipData, pre: 0.6, post: 0.6, top: 242, fit: "scale" },
  // ぶら下がった形から、足を振り上げて上がり、立つ（Freehang Climb）。最初に、かがんで跳んでつかまる
  hang: { data: hangData as ClipData, pre: 0.8, post: 0.5, top: 247, fit: "shift" },
};
/** hang で跳ぶ前にかがむ割合（pre のうち）と、かがむ深さ */
const HANG_DIP = 0.4;
const HANG_BEND = 0.5;

const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export class ClimbPoser {
  private readonly clips: Record<ClimbStyle, BakedClip>;

  /** hipsY は、立っているときの腰の高さ（メートル。足もとから） */
  constructor(private readonly hipsY: number) {
    this.clips = {
      step: new BakedClip(SPECS.step.data, hipsY),
      ledge: new BakedClip(SPECS.ledge.data, hipsY),
      hang: new BakedClip(SPECS.hang.data, hipsY),
    };
  }

  /** 形にかかる時間（秒） */
  time(style: ClimbStyle): number {
    const s = SPECS[style];
    return s.pre + this.clips[style].duration + s.post;
  }

  /**
   * よじ上る形をポーズに足す。rise は足もとごと上がる量、drop は腰が下がる量（どちらもメートル）、w は動きの重み。
   * 腰の高さは「足もと + 立っているときの腰の高さ + rise - drop」になる
   */
  apply(pose: Pose, rig: Rig, c: Climb): { rise: number; drop: number; w: number } {
    const clip = this.clips[c.style];
    const s = SPECS[c.style];
    const total = this.time(c.style);
    if (c.t < 0 || c.t >= total) return { rise: 0, drop: 0, w: 0 };
    const end = clip.duration - 1e-3;
    // Mixamo の腰の高さを、段の高さ（c.rise）に合わせる
    const a = s.fit === "scale" ? c.rise / (s.top * clip.unit) : 1;
    const b = s.fit === "shift" ? c.rise - s.top * clip.unit : 0;
    const hipAt = (t: number) => a * clip.hipsHeight(t) + b;
    const rest = this.hipsY;
    let w: number;
    let t: number;
    let hip: number;
    if (c.t < s.pre) {
      const k = c.t / s.pre;
      t = 0;
      if (c.style === "hang") {
        // かがんでから跳び上がり、ふちにつかまる
        const dip = k < HANG_DIP ? Math.sin((k / HANG_DIP) * Math.PI) : 0;
        if (dip > 0) bendLegs(pose, rig, HANG_BEND * dip);
        const up = smooth((k - HANG_DIP) / (1 - HANG_DIP));
        w = up;
        hip = k < HANG_DIP ? rest - 0.12 * dip : lerp(rest, hipAt(0), up);
      } else {
        w = smooth(k);
        hip = lerp(rest, hipAt(0), w);
      }
    } else if (c.t < s.pre + clip.duration) {
      w = 1;
      t = c.t - s.pre;
      hip = hipAt(t);
    } else {
      // 動きの最後の形から、上に立つ形へ
      const k = smooth((c.t - s.pre - clip.duration) / s.post);
      w = 1 - k;
      t = end;
      hip = lerp(hipAt(end), c.rise + rest, k);
    }
    if (w > 0) clip.addTo(pose, Math.min(t, end), w);
    const root = Math.min(Math.max(hip - rest, 0), c.rise);
    return { rise: root, drop: rest - (hip - root), w };
  }
}
