import type * as THREE from "three";
import type { Emotion } from "./messages";

// キャラの決まり。アプリ（actor.ts）は「いつ・どこへ・何をしているか」を決め、
// キャラの体（CharacterBody）は「それをどう見せるか」を決める。
// 人型（骨を回す）でも、スライム（形を変える）でも、同じ Motion を受け取って動く。
// 決めた理由は docs/decisions/010-characters.md。

/**
 * 毎フレーム、アプリからキャラの体に渡す「いま何をしているか」。
 * 長さはメートル、時間は秒。進み具合（k）は 0〜1。動いていないものは null か 0。
 * キャラが持たない動作は、受け取って何もしなければ省略になる。そのキャラなりの代わりの動きで見せてもよい。
 */
export interface Motion {
  /** 前のフレームからの時間と、動き始めてからの時間 */
  dt: number;
  time: number;
  /** このフレームで横に動いた量（CSS ピクセル。プラスで右）。歩く足の運びに使う。浮いているとき・つかまれているときは 0 */
  stride: number;
  /** このフレームで横に動いた量（CSS ピクセル）。つかまれてゆれる向きに使う */
  moved: number;
  /** 床から浮いている高さ（カーソルになって浮く分・ジャンプ・押すときに跳ぶ分の合計）と、クリックされてはねている高さ */
  lift: number;
  hop: number;
  /** カーソルになって浮いている度合いと、そのために浮いている高さ */
  floating: number;
  floatLift: number;
  /** つかまれている度合い */
  held: number;
  /** しゃがんでいる度合い */
  crouch: number;
  /** ジャンプ：crouch（かがむ）→ air（跳んでいる）→ land（着地してひざで受けとめる）と、その段階の進み */
  jump: { phase: "crouch" | "air" | "land"; k: number } | null;
  /**
   * 押す（pressAt）：手を伸ばしている度合い、押す場所が足もとの真ん中からどれだけ右（dx）・上（above）か。
   * 届かない高さなら、アプリが reach との差だけ跳ばせる（lift に入っている）
   */
  press: { k: number; dx: number; above: number } | null;
  /** 後ろを向いてジャンプで押す（pressAt の style）。いまの段階と進み。体は後ろ（画面のほう）を向いて見せる */
  leap: Leap | null;
  /** ポチ：手を出している度合いと、押す場所（足もとの真ん中から右・上。なければ体の前） */
  tap: { k: number; target?: { dx: number; above: number } } | null;
  /** タイピング：手を出している度合い、いま打った手（0 か 1）、最後にキーを打ってからの時間 */
  typing: { k: number; hand: number; sinceKey: number } | null;
  /** スクロール：構えている度合いと、手の高さ（0 = ひざの前、1 = 頭の上） */
  scroll: { k: number; high: number } | null;
  /**
   * 見る場所（画面の CSS ピクセル）と、足もとの位置。マウスを追いかけているときはカーソル。
   * 後ろを向いて跳んで押すときは、近づくところから押し終わるまで押す場所（screen：画面の中、体の後ろ側にある）
   */
  look: { x: number; y: number; feetX: number; groundY: number; screen?: boolean } | null;
  emotion: Emotion;
  /** 待機の動き（何も指示がないあいだ）。ほかの動きをしているあいだは null（重ねない。#146） */
  idle: IdleMotion | null;
  /**
   * 何もしないで立っている度合い（0〜1）。止まって少しすると 1 になり、ほかの動きが始まるとすぐ 0 に戻る。
   * 立って待っているあいだ、左右の足に交互に体重を乗せかえるのに使う
   */
  rest: number;
  /**
   * 使う人が Ctrl＋ドラッグで回した向き（ラジアン。プラスで体の正面が画面の右へ回る）。
   * アプリが体の入れ物ごと回すので、体はこの分を自分で回さなくてよい。カーソルを見る向きを計算するときに差し引く
   */
  spin: number;
}

/**
 * 待機の動きの種類。look（きょろきょろ）、shift（体重を乗せかえる）、yawn（あくび）、stretch（のび）、
 * neck（首を回す）、toeTap（つま先でトントン）、scratch（頭をかく）、phone（スマホをいじる）、
 * doze（こっくりこっくり → しゃがんで寝る。起こされるまで続く）、startle（はっと気づく）
 */
export type IdleAct =
  | "look"
  | "shift"
  | "yawn"
  | "stretch"
  | "neck"
  | "toeTap"
  | "scratch"
  | "phone"
  | "doze"
  | "startle";

/** 待機の動きの、いまの様子 */
export interface IdleMotion {
  act: IdleAct;
  /** 始めてからの時間と、この動きの長さ（秒。doze は終わらないので Infinity） */
  t: number;
  time: number;
  /** 重みづけ（0〜1）。ほかの動きが来たら、すばやく 0 へ下げてから消す */
  w: number;
  /** 左右どちら向きにするか（1 か -1）。同じ動きでも毎回少し変える */
  side: number;
  /** 眠さ（0〜1）。時間帯で決まる（朝〜昼は眠い） */
  sleepy: number;
  /** はっと気づく（startle）とき：その前にしていた動き。そこからなめらかに戻す */
  prev?: IdleMotion;
}

/**
 * 後ろを向いてジャンプで押す動きの、いまの段階。
 * turn（後ろを向く）→ reach（手を伸ばす）→ tiptoe（つま先立ちをくり返す）→ giveup（届かず手を下ろす）→
 * crouch（かがむ）→ push（ひざを伸ばして床をける）→ air（跳んで、いちばん上で押して、落ちる）→ land（着地してひざで受けとめる）→ turnBack（向き直る）。
 * reach・tiptoe・giveup は style が "stretch" のときだけ
 */
export interface Leap {
  style: "stretch" | "leap";
  phase: "turn" | "reach" | "tiptoe" | "giveup" | "crouch" | "push" | "air" | "land" | "turnBack";
  /** その段階の進み（0〜1） */
  k: number;
  /** つま先立ちで上がっている度合い（0〜1。tiptoe のときだけ） */
  pop: number;
  /** 跳ぶ高さ（メートル。足もとが床からいちばん高く上がる高さ）。アプリが lift に入れている */
  height: number;
}

/** キャラの体。アプリは object を足もとの位置に置き、毎フレーム pose → （置く）→ settle の順に呼ぶ */
export interface CharacterBody {
  /** 3D の体。原点が足もとの真ん中、正面が +z。向き（体を回す）と形は、体が自分で決める */
  readonly object: THREE.Object3D;
  /** 背の高さ。吹き出しを頭の上に出す・画面の上に出ないようにするのに使う */
  readonly height: number;
  /** 跳ばずに押せる高さ（足もとから）。これより高い場所を押すときは、アプリが足りない分だけ跳ばせる */
  readonly reach: number;
  /** 押す部分（人型なら押す腕の肩）が、体の真ん中から右にずれている長さ。押す場所の真下へ歩くとき、この分ずらす */
  readonly pressOffset: number;
  /**
   * 後ろを向いて跳んで押すとき（pressAt の style）の、伸ばした指先の場所（足もとの真ん中から画面の右へ leapOffset、上へ leapReach）。
   * 人型は腕を斜めに伸ばすので、押す場所の真下ではなく、この分だけ左に立つ。なければ pressOffset と reach を使う
   */
  readonly leapOffset?: number;
  readonly leapReach?: number;
  /** 「マウスカーソルになる」で、カーソルにつける点（足もとの真ん中から右・上） */
  readonly pointer: { x: number; y: number };
  /** 手もとの高さ（足もとから）。打った文字を出す場所 */
  readonly handHeight: number;
  /** pose のあとの値：腰が下がった量、体の動きで浮いた量、体と伸ばした手のいちばん上（足もとから、浮いた分を除く） */
  readonly drop: number;
  readonly rise: number;
  readonly top: number;
  /** この体が見せられる待機の動き。入っていない動きは、アプリが選ばない */
  readonly idleActs: readonly IdleAct[];
  /** いまの動きに合わせて形（ポーズ）を決める */
  pose(m: Motion): void;
  /** 足もとの位置に置いたあとに呼ぶ。表情、服やゆれもの。dx・dy はこのフレームで体が動いた量（メートル） */
  settle(m: Motion, dx: number, dy: number): void;
  /** アプリに入れた直後に1回呼ぶ（ゆれものを、いまの位置で止めておく） */
  reset?(): void;
  /** ポチの波紋を出す場所（人型なら右手の指先。3D の位置）。なければ null */
  fingertip(): THREE.Vector3 | null;
  /** 体を替えるときに呼ぶ。GPU のメモリを返す */
  dispose(): void;
}

/** キャラの定義。characters/index.ts の一覧に足すと、切り替えのメニューに出る */
export interface CharacterDef {
  /** 切り替えの指示（setCharacter）で使う名前。英小文字 */
  id: string;
  /** メニューに出す名前 */
  name: string;
  /** 「セリフを試す」で表示するセリフ */
  sampleLines?: readonly [string, ...string[]];
  /** アプリを終了するときに表示するセリフ */
  farewellLines?: readonly [string, ...string[]];
  /** 体を作る（モデルを読む） */
  create(): Promise<CharacterBody>;
}
