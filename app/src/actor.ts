import * as THREE from "three";
import type { CharacterBody, IdleAct, IdleMotion, Leap, Low, LowReach, Motion } from "./character";
import { IdleClock } from "./idle";
import type { AgentState, Emotion, LowSample, PressStyle } from "./messages";
import { clamp, PX_PER_METER, Stage } from "./stage";

// アプリ側の共通の口。指示（歩く・押す・しゃべる・表情など）を受け取り、いつ・どこへ・何をしているかを決める。
// 見せ方（骨を回す・形を変える）は、キャラの体（character.ts の CharacterBody）に任せる。
// 決めた理由は docs/decisions/010-characters.md。

/** 移動の速さ（CSS ピクセル/秒） */
const WALK_SPEED = 500;
/** 画面の左右の端から、これより外には出ない（CSS ピクセル） */
const EDGE = 60;
/** はねる時間（秒）と高さ（メートル） */
const HOP_TIME = 0.45;
const HOP_HEIGHT = 0.18;
/** 割り込み前の表示から次のポーズへ移る時間（秒） */
const TRANSITION_TIME = 0.12;
/** 押すときの、手を伸ばす（ジャンプする）時間と着地する時間（秒）。#85 のモックと同じ */
const PRESS_RISE = 0.58;
const PRESS_LAND = 0.49;
/**
 * 後ろを向いてジャンプで押す（pressAt の style）。人の動きに合わせた時間（秒）と高さ（メートル）。
 * stretch：背伸び（つま先立ちを POP_COUNT 回すばやくくり返す）→ 届かない → かがんでジャンプ。leap：最初から深くかがんで大きく跳ぶ
 */
const LEAP_TURN = 0.52; // 後ろを向く・向き直る
const LEAP_REACH = 0.7; // 手を前へ出してから、まっすぐ上へ伸ばす
const POP_COUNT = 3; // つま先立ちの回数
const POP_TIME = 0.5; // つま先立ち 1 回（すばやく上がり、少しこらえて下り、ひと息つく）
const POP_RISE = 0.07; // つま先立ちで上がる高さ
const LEAP_GIVEUP = 0.6; // 届かず、体をまっすぐに戻して腕を引っ込める
const LEAP_CROUCH = { stretch: 0.32, leap: 0.45 }; // ひざを曲げてかがむ（はずみをつける）
const LEAP_PUSH = { stretch: 0.12, leap: 0.16 }; // 曲げたひざを伸ばして床をける（まだ足は床についている）
const LEAP_LAND = { stretch: 0.6, leap: 0.75 }; // 着地して、ひざを大きめに曲げていって受けとめ、立つ
/** 跳んで押すのは、これ以上跳ばないと届かない場所だけ。それより低い場所は、背伸びで届いてしまうので、ふつうに押す */
const LEAP_MIN = 0.15;
/** 見本で押す場所の高さ：手を上げた高さより、これだけ上（背伸びは届きそうで届かない高さ、大ジャンプは 1 m 近く上） */
const SAMPLE_ABOVE = { stretch: 0.21, leap: 0.85 };
/** 見本で低いところを押す場所：いま立っているところから横へこれだけ（CSS ピクセル） */
const SAMPLE_LOW_AWAY = 150;
/** とびおりる見本で押す場所：腹ばいでいっぱいにのりだして届く深さより、これだけ下（メートル） */
const SAMPLE_DROP_BELOW = 0.25;
const GRAVITY = 9.8; // 跳ぶ・落ちる速さは重力に合わせる（メートル/秒²）
/**
 * 低いところを押す（押す場所が、手を下ろした高さより低いとき）。時間は秒、高さはメートル。
 * しゃがんで押す：しゃがむ → 指先でつんと押す → 指を戻す → ぴょこんと立つ
 */
const SQUAT_DOWN = 0.4;
const POKE_OUT = 0.16;
const POKE_BACK = 0.18;
const SQUAT_UP = 0.36;
const SQUAT_POP = 0.04; // 立ち上がるはずみで、少し浮く高さ
/**
 * 腹ばいで手を伸ばす（押す場所が足もとより下）：しゃがんで手をつく → 足を後ろへ出して腹ばい → 手を下へ伸ばす →
 * 届かなければ、ぐっとのりだすのを STRAIN_COUNT 回くり返す → 手を戻す → 起き上がる
 */
const EDGE_KNEEL = 0.38;
const EDGE_FLOP = 0.32;
const EDGE_REACH = 0.45;
const EDGE_WAVE = 0.6; // 届きそうで届かず、指先をぱたぱたさせる
const EDGE_LEAN = 0.28; // もうひとのりだしして届かせる
const STRAIN_COUNT = 3;
const STRAIN_TIME = 0.5;
const EDGE_BACK = 0.35;
const EDGE_GETUP = 0.32;
/** 腹ばいで手を伸ばすとき、足場のふちは、押す場所のこれだけ手前（メートル） */
const EDGE_LIP = 0.11;
/** 下へ伸ばした手の先から、これだけ下まで写す（CSS ピクセル。そでが手より先まである） */
const LOW_MARGIN = 40;
/** のりだす量がこれより小さければ、ぱたぱたせずにそのまま押す */
const LEAN_EASY = 0.12;
/**
 * とびおりる：ふちでかがむ → 小さく跳んで落ちる → 着地してひざで受けとめ、立つ。
 * 落ちる速さは重力に合わせるが、コートが広がって空気を受けるので、DROP_SPEED（メートル/秒）より速くはならない
 * （速すぎると、通りすぎるときに手でタッチするのが見えない）
 */
const DROP_READY = 0.24;
const DROP_HOP = 0.12; // とびおりるとき、いったん跳び上がる高さ
const DROP_SPEED = 3.2;
const DROP_LAND = 0.62;
/** とびおりるのは、床からこれ以上高いところに立っているときだけ */
const DROP_MIN = 0.1;
const DROP_TOUCH_BELOW = 0.04; // 落ちながら押すのは、押す場所が肩よりこれだけ下に来たとき（メートル）
const DROP_DRIFT = 0.25; // 押したあと、横の速さがゆるむ時間（秒）
/** release が来なくても、押したまま待つのはここまで（秒） */
const PRESS_HOLD_MAX = 5;
/** release が来てから、最低これだけは押したままにする（秒）。すぐ戻ると押したように見えない */
const PRESS_HOLD_MIN = 0.2;
/** 押す場所で下のアプリにクリックを通す半径（CSS ピクセル） */
const PRESS_CLICK_RADIUS = 24;
/** ジャンプ：かがむ時間、跳んでいる時間、着地してから立つまでの時間（秒）と、跳ぶ高さ（メートル） */
const JUMP_CROUCH = 0.16;
const JUMP_AIR = 0.5;
const JUMP_LAND = 0.24;
const JUMP_HEIGHT = 0.45;
/** しゃがむ：下がる時間と立ち上がる時間（秒）、しゃがんでいる長さを指定しなかったときの長さ（秒） */
const CROUCH_DOWN = 0.28;
const CROUCH_UP = 0.32;
const CROUCH_HOLD = 1.5;
/** 手もとのボタンを押す動きにかける時間（秒） */
const TAP_OUT = 0.14;
const TAP_HOLD = 0.08;
const TAP_BACK = 0.22;
/**
 * 対象を押すクリック（秒）：向き直る時間（POINT_TURN）、腕を動かし始める時刻（POINT_REACH）、指先が届く時刻（POINT_CONTACT）。
 * 腕は、向き直り終わる前から動かし始める
 */
const POINT_TURN = 0.48;
const POINT_REACH = 0.28;
const POINT_CONTACT = 1.0;
/**
 * 腕を動かし始めてから指先が届くまで（0〜1）の、どこからどこまでで動かすか。順に、少しずつ重ねる：
 * ひじを外へ張って曲げる（raise）→ 人差し指だけを出した手の形にする（shape）→ 人差し指を曲げる（hook）→
 * 前腕を回す（roll）→ 押す場所へ手を伸ばす（extend）。人差し指は、届く直前に伸ばす（poke）。ひじは、伸ばすあいだに戻す（tuck）
 */
const POINT_STAGES = {
  raise: [0, 0.36],
  shape: [0.14, 0.4],
  hook: [0.3, 0.5],
  roll: [0.46, 0.76],
  extend: [0.6, 1],
  poke: [0.84, 1],
  tuck: [0.62, 1],
} as const;
/** 指先が届いたときにも残す、ひじの張り（0〜1） */
const POINT_ELBOW_KEEP = 0.35;
/** 伸ばす前に、手を引く大きさ（構えた所から押す場所までの長さに対する割合） */
const POINT_WINDUP = 0.15;
/** 伸ばす速さの山を、どれだけ終わりへ寄せるか（1 で真ん中。大きいほど、届く直前が速い） */
const POINT_SNAP = 1.4;
const POINT_WITHDRAW = 0.38;
const POINT_RETURN_TURN = 0.15;
const POINT_RETURN_TIME_SCALE = 1.45;
/** パネルを出してから、はじめに押すまで（秒） */
const PANEL_READY = 0.5;
/** スクロール：シャッターを1回動かす時間（秒）と、長さを指定しなかったときの長さ（秒） */
const SCROLL_STROKE = 0.9;
/** 後ろを向くのにかかる時間（秒）。このあいだは、シャッターを動かし始めない */
const SCROLL_TURN_TIME = 0.35;
const SCROLL_TIME = 1.8;
/** タイピング：1文字を打つ間隔（秒。少しばらつかせる）と、手を出す・戻す時間（秒） */
const KEY_INTERVAL = 0.13;
const TYPE_READY = 0.3;
/** マウスを追いかける：カーソルとの横の距離がこれより離れたら歩き出す。カーソルのこれだけ手前で止まる（CSS ピクセル） */
const CHASE_START = 110;
const CHASE_STOP = 70;
/**
 * マウスを追いかけるときの速さ。人が何かに近づくときのように、
 * 加速して上限の速さ（WALK_SPEED）で歩き、近づいたら減速して、カーソルの CHASE_PAUSE 手前でいったん止まる。
 * CHASE_PAUSE_TIME だけ立ち止まってから、CHASE_CREEP の速さでゆっくり CHASE_STOP まで寄る
 */
const CHASE_ACCEL = 900; // 加速の度合い（CSS ピクセル/秒²）
const CHASE_DECEL = 800; // 減速の度合い（CSS ピクセル/秒²）
const CHASE_PAUSE = 170; // いったん止まる距離（CSS ピクセル）
const CHASE_PAUSE_TIME = 0.45; // 立ち止まる時間（秒）
const CHASE_CREEP = 70; // ゆっくり寄る速さ（CSS ピクセル/秒）
/** カーソルになる：ついていく速さ（1/秒） */
const FLOAT_FOLLOW = 9;
/** つかんでからこれだけ動かしたら、クリックでなくドラッグとみなす（CSS ピクセル） */
const DRAG_START = 6;
/** Ctrl＋ドラッグで回すとき、横に 1 CSS ピクセル動かして回る角度（ラジアン）。300 ピクセルで 1 周 */
const SPIN_PER_PX = (Math.PI * 2) / 300;
/** 正面へ戻る速さ（1 秒あたり、残りの角度のこの割合ずつ戻る） */
const SPIN_RETURN = 4;
/**
 * よける：ほかのアプリで何かをドラッグしているカーソルが近づいたら、横へ歩いてよける。
 * 体の中心からこの横の距離（CSS ピクセル）より近く、頭の DODGE_ABOVE 上から足もとまでに来たら、よけ始める
 */
const DODGE_NEAR = 90;
const DODGE_ABOVE = 140;
/** カーソルから横にこれだけ離れたところまで歩く（CSS ピクセル） */
const DODGE_CLEAR = 200;
/** 気づいてカーソルのほうを見てから、歩き出すまでの時間（秒） */
const DODGE_NOTICE = 0.18;
/** よけて歩く速さ（CSS ピクセル/秒）。ふだん（WALK_SPEED）より少し急ぎ足 */
const DODGE_SPEED = 620;
/** よけ終わってから、またよけるまでに最低これだけ待つ（秒）。行ったり来たりしすぎないように */
const DODGE_REST = 0.35;
/**
 * 立って待っている度合い（Motion.rest）：止まってから上がり始めるまでの時間、上がりきるまでの時間、
 * ほかの動きが始まってから 0 に戻るまでの時間（秒）
 */
const REST_DELAY = 0.6;
const REST_IN = 1.2;
const REST_OUT = 0.25;
/** デスクトップの上のキャラ。舞台の床の上に立ち、指示された動きをする。見た目はキャラの体（body）が決める */
export class Actor {
  /** 足もとの位置（ウィンドウの左からの CSS ピクセル） */
  x = 0;

  /** 足もとの位置に置く入れ物。キャラの体（body.object）をこの中に入れる */
  private readonly root = new THREE.Group();
  /** まだどこにも動かされていない（最初の場所にいる） */
  private atHome = true;
  private walk: {
    from: number;
    to: number;
    t: number;
    time: number;
    onArrive?: (interrupted: boolean) => void;
    /** よけるための歩き（ほかの指示の歩きではない） */
    dodge?: boolean;
  } | null = null;
  /** ほかのアプリで何かをドラッグしている（NEMU. の外で押したボタンを押したまま） */
  private outsideDrag = false;
  /** よける動き。notice はカーソルに気づいて見ている、walk は歩いてよけている、rest はよけ終わって一息 */
  private dodge: { phase: "notice" | "walk" | "rest"; t: number; to: number } | null = null;
  private hopT = -1; // -1 ははねていない
  /** いま何をしているか（#163）と、その状態になってからの時間、状態のゆれの強さ（0〜1） */
  private state: AgentState = "idle";
  private stateT = 0;
  private stateAmount = 0;
  /** ジャンプ。t はジャンプを始めてからの時間（秒） */
  private jumping: {
    t: number;
    /** 別の高さへ跳び移るとき：跳ぶ前と着く先の、足もとの高さ（CSS ピクセル）。跳んでいる時間（秒） */
    fromY?: number;
    toY?: number;
    air: number;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** 立っている高さ（足もと。ウィンドウの上からの CSS ピクセル）。null なら床（タスクバーの上） */
  private ground: number | null = null;
  /** つかまれている（ドラッグされている）とき：つかんだ場所と足もとの差（CSS ピクセル）と、動かした量 */
  private drag: { offX: number; offY: number; moved: number; originalGround: number | null } | null = null;
  /** 使う人が回した向き（ラジアン）。足もとの真ん中を通る縦の軸で、体の入れ物ごと回す */
  private spin = 0;
  /** Ctrl＋ドラッグで回しているとき：前のカーソルの横の位置と、動かした量（CSS ピクセル） */
  private spinDrag: { lastX: number; moved: number } | null = null;
  /** 正面へ戻している途中 */
  private spinBack = false;
  /** つかまれている度合い（0〜1）。ぶらさがる形に使う */
  private held = 0;
  /** しゃがむ。t はしゃがみ始めてからの時間、hold はしゃがんでいる長さ（秒） */
  private crouching: { t: number; hold: number; onDone?: (interrupted: boolean) => void } | null = null;
  /** ポチ。画面上の対象か、手もとに出しているパネルを押す */
  private tapping: {
    t: number;
    target?: { x: number; y: number; side: 1 | -1 };
    action?: { id?: number; released: boolean };
    touched: boolean;
    onTouch?: () => void;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  private tapSide: 1 | -1 = 1;
  /** スクロール。down が true なら下へ（手を下へなでる） */
  private scrolling: {
    t: number;
    time: number;
    down: boolean;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** タイピング。shown はもう打った文字数、next は次の文字を打つ時刻（秒） */
  private typing: {
    t: number;
    text: string;
    shown: number;
    next: number;
    /** 左右どちらの手で打っているか（1 文字ごとに替える） */
    hand: number;
    /** 最後に文字を打った時刻（秒） */
    lastKey: number;
    onKey?: (typed: string) => void;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** 体の前の透明なパネルを出しているか（裏操作モード、#187）。shown は見えている度合い、next は次に押すまでの秒 */
  private panelOn = false;
  private panelShown = 0;
  private panelNext = 0;
  private onPanelPoke?: () => void;
  /** マウスカーソルとのかかわり方。chase は追いかける、become はカーソルになる（指先がカーソルにつく） */
  private follow: "chase" | "become" | null = null;
  /** 後ろを向いて跳んで押すとき、近づくところから見続ける押す場所（CSS ピクセル） */
  private gaze: { x: number; y: number } | null = null;
  /** マウスカーソルの位置（ウィンドウの左上からの CSS ピクセル）。ウィンドウの外なら null */
  private cursor: { x: number; y: number } | null = null;
  /**
   * 追いかける動き。idle は止まっている、approach は大きく近づく、pause は手前で立ち止まる、creep はゆっくり寄る。
   * v は横の速さ（CSS ピクセル/秒。プラスで右）、t は立ち止まってからの時間（秒）
   */
  private chase: { phase: "idle" | "approach" | "pause" | "creep"; v: number; t: number } = {
    phase: "idle",
    v: 0,
    t: 0,
  };
  /** カーソルになって浮いている度合い（0〜1）と、床から浮いている高さ（メートル） */
  private floating = 0;
  private floatLift = 0;
  /** しゃがんでいる度合い（0〜1）。しゃがむときにだんだん変わる */
  private crouchAmount = 0;
  /**
   * 押す動き。phase は rise（手を伸ばす・跳ぶ）→ hold（押したまま）→ land（戻る）。
   * style があれば、後ろを向いてジャンプで押す（phase は使わず、t の時間割で進む。updateLeap）
   */
  private press: {
    x: number;
    y: number;
    id?: number;
    style?: PressStyle;
    phase: "rise" | "hold" | "land";
    t: number;
    released: boolean;
    /** style の動き・低いところを押す動きで、もう onTouch を呼んだか */
    touched?: boolean;
    /** 低いところを押す動き（updateLow）。あれば phase は使わない */
    low?: LowPress;
    onTouch?: () => void;
    onDone?: (interrupted: boolean) => void;
  } | null = null;
  /** 押す動きの進み（0 = 立っている、1 = 手が押す場所に届いている） */
  private reach = 0;
  private lift = 0; // 床からの高さ（メートル）
  private emotion: Emotion = "neutral";
  private time = 0;
  private transition: {
    elapsed: number;
    offsetY: number;
    heightTime: number;
    pose: {
      object: THREE.Object3D;
      position: THREE.Vector3;
      rotation: THREE.Quaternion;
      scale: THREE.Vector3;
    }[];
  } | null = null;
  /** 待機の動き（何も指示がないあいだ）の時間割 */
  private readonly idleClock = new IdleClock();
  private idle: IdleMotion | null = null;
  /** 何もしないで立っている度合い（0〜1。Motion.rest） */
  private rest = 0;
  /** 吹き出しでしゃべっているあいだ。待機の動きをしない */
  talking = false;

  constructor(
    private readonly stage: Stage,
    private body: CharacterBody,
  ) {
    stage.scene.add(this.root);
    this.root.add(body.object);
    castShadow(body.object);
    stage.clipInside(body.object);
  }

  /** キャラの体を替える。前の体は捨てる。動きの途中でも、そのまま新しい体で続ける */
  setBody(body: CharacterBody) {
    this.transition = null;
    this.root.remove(this.body.object);
    this.body.dispose();
    this.body = body;
    this.root.add(body.object);
    castShadow(body.object);
    this.stage.clipInside(body.object);
    this.root.updateMatrixWorld(true);
    body.reset?.();
  }

  /** 床から浮いている高さ（メートル。ジャンプ・カーソルになって浮く分・体の動きで浮いた分の合計）。影を落とすのに使う */
  get liftHeight(): number {
    return this.lift;
  }

  /** 頭の上の高さ（ウィンドウの上からの CSS ピクセル） */
  get headY(): number {
    return this.groundY - (this.body.height - this.body.drop + this.lift) * PX_PER_METER;
  }

  /** ポチで押すところ（人型なら右手の指先）がいまある場所（ウィンドウの左上からの CSS ピクセル）。なければ null */
  get fingertip(): { x: number; y: number } | null {
    const tip = this.body.fingertip();
    return tip ? { x: tip.x * PX_PER_METER, y: this.stage.height - tip.y * PX_PER_METER } : null;
  }

  /** 体と伸ばした手のいちばん上（ウィンドウの上からの CSS ピクセル）。キャンバスをここまで写す */
  get topY(): number {
    return this.groundY - (this.body.top + this.lift) * PX_PER_METER;
  }

  /** 体の前の手より少し下の高さ（ウィンドウの上からの CSS ピクセル）。打った文字などを手もとに出すのに使う */
  get handY(): number {
    return this.groundY - (this.body.handHeight - this.body.drop + this.lift) * PX_PER_METER;
  }

  /**
   * 足もとより下へ伸ばした手のいちばん下（ウィンドウの上からの CSS ピクセル）。キャンバスをここまで写す。
   * 腹ばいで手を下へ伸ばしているあいだだけ。伸ばしていなければ -Infinity
   */
  get bottomY(): number {
    const p = this.press;
    return p?.low?.kind === "edge" ? p.y + LOW_MARGIN : -Infinity;
  }

  /**
   * 見えない足場（Stage.cut に渡す）。しゃがむ・腹ばいになっているあいだだけ、足もとの高さに置く。
   * 腹ばいで手を下へ伸ばすときは、押す場所の手前をふちにして、その先は足場がないことにする
   */
  get footing(): { floor: number; edge?: number; side?: 1 | -1 } | null {
    const p = this.press;
    const low = p?.low;
    if (!p || !low) return null;
    const step = low.steps[low.at]?.[0];
    if (step === "air" || step === "land") return null;
    if (low.kind === "squat") return { floor: this.groundY };
    return { floor: this.groundY, edge: p.x - low.side * EDGE_LIP * PX_PER_METER, side: low.side };
  }

  /**
   * クリックを下のアプリに通すか。押す場所の近くと、カーソルになっているあいだ、ほかのアプリで何かをドラッグしているあいだ
   * （NEMU. の上で離しても、下のアプリに落とせるように）は、NEMU. の上でもクリックを通す
   */
  passesClicksAt(x: number, y: number): boolean {
    const press = this.press;
    return this.outsideDrag || (this.follow === "become" && !this.commandActive) ||
      (press !== null && Math.hypot(x - press.x, y - press.y) <= PRESS_CLICK_RADIUS);
  }

  /** マウスカーソルの位置を知らせる。ウィンドウの外なら null */
  setCursor(p: { x: number; y: number } | null) {
    // カーソルが NEMU. の近くで動いたら、待つのをやめる（スマホ中・居眠り中なら、はっと気づく）
    const before = this.cursor;
    if (p && before && Math.hypot(p.x - before.x, p.y - before.y) > 2 && this.isNear(p.x, p.y)) {
      this.idleClock.wake(true);
    }
    this.cursor = p;
  }

  /**
   * ほかのアプリで何かをドラッグしているかを知らせる。ドラッグしているカーソルが近づいたら、NEMU. は横へよける。
   * 止まっているカーソルや、ボタンを押していないカーソルではよけない（迷っている・読んでいるだけかもしれない）
   */
  setOutsideDrag(active: boolean) {
    this.outsideDrag = active;
  }

  /**
   * マウスカーソルとのかかわり方を決める。"chase" はカーソルの下へ歩いて追いかけ、カーソルを見る。
   * "become" はカーソルのところへ浮かんでいき、指先をカーソルにつけて、いっしょに動く。null でやめる（その場に下りる）
   */
  setFollow(mode: "chase" | "become" | null) {
    if (this.follow === mode) return;
    if (this.follow === "become" && this.floating > 0) {
      this.beginTransition();
      this.floatLift = this.floating = 0;
    }
    this.follow = mode;
    this.atHome = false;
    if (mode === "become") {
      this.interruptMotion()();
    }
  }

  private beginTransition() {
    if (this.time === 0) return;
    const offsetY = this.root.position.y - this.stage.toWorld(this.x, this.groundY).y;
    this.transition = {
      elapsed: 0,
      offsetY,
      // 高いところで止めたときは、ポーズを切り替えながら元の高さへゆっくり下りる。
      heightTime: Math.max(TRANSITION_TIME, Math.sqrt((2 * Math.max(0, offsetY)) / GRAVITY)),
      pose: (this.body.poseObjects ?? [this.body.object]).map((object) => ({
        object,
        position: object.position.clone(),
        rotation: object.quaternion.clone(),
        scale: object.scale.clone(),
      })),
    };
    this.body.resetMotion?.();
  }

  /** 状態を先に片づけ、次の動きを設定してから中断を通知する。 */
  private interruptMotion(forceTransition = false): () => void {
    if (forceTransition || this.busy || this.dodge || this.chase.phase !== "idle" ||
      this.floating > 0 || this.held > 0 || this.idle || this.rest > 0) {
      this.beginTransition();
    }
    const done = this.walk?.onArrive ?? this.press?.onDone ?? this.jumping?.onDone ?? this.crouching?.onDone ??
      this.scrolling?.onDone ?? this.tapping?.onDone ?? this.typing?.onDone;
    this.walk = null;
    this.press = null;
    this.jumping = null;
    this.crouching = null;
    this.scrolling = null;
    this.tapping = null;
    this.typing = null;
    this.dodge = null;
    this.gaze = null;
    this.chase = { phase: "idle", v: 0, t: 0 };
    this.hopT = -1;
    this.crouchAmount = this.floatLift = this.floating = 0;
    this.rest = 0;
    return () => done?.(true);
  }

  /** つかまれている間は手動操作を優先する。追従は、指示された動きが終わってから再開する。 */
  private startMotion(onDone: ((interrupted: boolean) => void) | undefined, start: () => void) {
    if (this.drag) {
      onDone?.(true);
      return;
    }
    const notify = this.interruptMotion();
    start();
    notify();
  }

  /**
   * 画面の位置が NEMU. の近くか。動きではみ出す分の余白を含む。
   * 当たり判定でピクセルを読む前の下調べに使う（遠いところでは読まずに済む）。
   */
  isNear(x: number, y: number): boolean {
    const h = this.body.height * PX_PER_METER;
    return Math.abs(x - this.x) < h * 0.6 && y > this.headY - h * 0.3 && y < this.groundY + 10;
  }

  /**
   * x の真下まで床の上を移動する。着いたら onArrive(false) を呼ぶ。
   * 着く前に次の walkTo が来たら、前の移動は onArrive(true)（途中で止められた）で終わる。
   * 歩くあいだは、進む向きへ体を回し、足を運ぶ。いま立っている高さのまま歩く（高さを変えるのは moveTo）
   */
  walkTo(x: number, onArrive?: (interrupted: boolean) => void) {
    this.startMotion(onArrive, () => this.startWalk(x, onArrive));
  }

  private startWalk(x: number, onArrive?: (interrupted: boolean) => void) {
    this.atHome = false;
    const to = this.clampX(x);
    const time = Math.max(0.25, Math.abs(to - this.x) / WALK_SPEED);
    this.walk = { from: this.x, to, t: 0, time, onArrive };
  }

  /**
   * (x, y)（CSS ピクセル）に手を伸ばして押す。真下にいなければ、先に歩いていく。
   * 手が届かない高さならジャンプする。手が届いたら onTouch を呼び、release() まで押したまま待つ。
   * 着地したら onDone(false) を呼ぶ。
   * 終わる前に次の pressAt が来たら、前の押す動きは onDone(true) で終わる
   */
  pressAt(
    x: number,
    y: number,
    onTouch?: () => void,
    onDone?: (interrupted: boolean) => void,
    style?: PressStyle,
    id?: number,
  ) {
    this.startMotion(onDone, () => this.startPress(x, y, onTouch, onDone, style, id));
  }

  private startPress(
    x: number, y: number, onTouch?: () => void, onDone?: (interrupted: boolean) => void, style?: PressStyle, id?: number,
  ) {
    // 跳んで押す動きは、いま立っているところから手が届かない高さのときだけ。届く高さなら、ふつうに押す
    if (style && this.leapNeed(y) < LEAP_MIN) style = undefined;
    // 手を下ろした高さより低い場所は、しゃがむ・腹ばいになる・とびおりる（体がその動きを持っていれば）
    const reach = this.body.low;
    if (!style && reach && (this.groundY - y) / PX_PER_METER < reach.hand) {
      this.pressLow(reach, x, y, onTouch, onDone, id);
      return;
    }
    const start = () => {
      this.press = { x, y, id, style, phase: "rise", t: 0, released: false, onTouch, onDone };
    };
    this.gaze = style ? { x, y } : null;
    // 押す部分（人型なら左腕。画面の右の肩）が押す場所の真下に来るところまで歩く。
    // 後ろを向いて跳んで押すときは、斜めに伸ばした指先が押す場所に来るところまで
    const offset = style ? (this.body.leapOffset ?? this.body.pressOffset) : this.body.pressOffset;
    const to = x - offset * PX_PER_METER;
    if (Math.abs(this.clampX(to) - this.x) > 4) {
      this.startWalk(to, (interrupted) => (interrupted ? onDone?.(true) : start()));
    } else {
      start();
    }
  }

  /** 実操作では、足場の高さと指先の届く範囲に合わせて押し方を選ぶ。 */
  pressForAction(x: number, y: number, onTouch: () => void, onDone: (interrupted: boolean) => void, id?: number) {
    const press = () => {
      const rise = this.leapNeed(y);
      const style = rise < LEAP_MIN ? undefined : rise <= this.body.height / 2 ? "stretch" : "leap";
      const above = (this.groundY - y) / PX_PER_METER;
      const offset = !style && above >= (this.body.low?.hand ?? 0) ? this.body.pointTapOffset?.(above) : null;
      if (offset != null) {
        const preferred = x < this.x ? -1 : 1;
        // 画面端で押す位置の片側に立てないなら、反対側に回る。
        const desired = x - preferred * offset * PX_PER_METER;
        const side = Math.abs(this.clampX(desired) - desired) < 4 ? preferred : preferred === 1 ? -1 : 1;
        const to = x - side * offset * PX_PER_METER;
        this.startMotion(onDone, () => {
          const start = () => {
            this.tapping = { t: 0, target: { x, y, side }, action: { id, released: false }, touched: false, onTouch, onDone };
          };
          if (Math.abs(this.clampX(to) - this.x) > 4) {
            this.startWalk(to, (interrupted) => interrupted ? onDone(true) : start());
          } else {
            start();
          }
        });
        return;
      }
      this.pressAt(x, y, onTouch, onDone, style, id);
    };
    if (y > this.groundY && y < this.stage.floorY && this.stage.floorY - this.groundY >= 4) {
      const landing = Math.min(this.stage.floorY, y + this.body.height * PX_PER_METER * 0.45);
      this.moveTo(x, landing, (interrupted) => interrupted ? onDone(true) : press());
    } else {
      press();
    }
  }

  /** 実際のクリックが終わったら、押した手を戻す */
  release(id?: number) {
    if (this.press && this.press.id === id) this.press.released = true;
    const tap = this.tapping?.action;
    if (tap && tap.id === id) tap.released = true;
  }

  /**
   * ポチの見本。場所の指定がなければ、押す側を交互に変える。指先が届いたら onTouch を呼ぶ。
   */
  tap(x?: number, y?: number, onTouch?: () => void, onDone?: (interrupted: boolean) => void) {
    this.startMotion(onDone, () => {
      const side: 1 | -1 = x === undefined ? this.tapSide : x < this.x ? -1 : 1;
      const target = x !== undefined && y !== undefined
        ? { x, y, side }
        : { x: this.x + side * this.body.height * PX_PER_METER * 0.29,
            y: this.groundY - this.body.height * PX_PER_METER * 0.65, side };
      this.tapSide = target.side === 1 ? -1 : 1;
      this.tapping = { t: 0, target, touched: false, onTouch, onDone };
    });
  }

  /** パネルや物理キーのために、今の位置で手前を短く押す。 */
  tapInFront(onTouch?: () => void, onDone?: (interrupted: boolean) => void) {
    this.startMotion(onDone, () => {
      this.tapping = { t: 0, touched: false, onTouch, onDone };
    });
  }

  /**
   * seconds 秒（省くと 1.8 秒）、後ろを向いて、シャッターを開け閉めするように全身を使って、スクロールしているように見せる。
   * down が true なら下へ、false なら上へ。終わったら onDone(false)。終わる前に次の scroll が来たら、前は onDone(true)
   */
  scroll(down: boolean, seconds = SCROLL_TIME, onDone?: (interrupted: boolean) => void) {
    this.startMotion(onDone, () => {
      this.scrolling = { t: 0, time: Math.max(SCROLL_STROKE, seconds), down, onDone };
    });
  }

  /**
   * text をキーボードで打っているように手を動かす（本当には打たない）。1文字打つたびに onKey(それまでに打った文字) を呼ぶ。
   * x があれば、先にその真下まで歩く（検索欄の下へ行って打つ）。打ち終わったら onDone(false)。
   * 終わる前に次の typeText が来たら、前は onDone(true)
   */
  typeText(
    text: string,
    x?: number,
    onKey?: (typed: string) => void,
    onDone?: (interrupted: boolean) => void,
  ) {
    const start = () => {
      this.typing = { t: 0, text, shown: 0, next: TYPE_READY, hand: 0, lastKey: -1, onKey, onDone };
    };
    this.startMotion(onDone, () => {
      if (x !== undefined && Math.abs(this.clampX(x) - this.x) > 4) {
        this.startWalk(x, (interrupted) => (interrupted ? onDone?.(true) : start()));
      } else {
        start();
      }
    });
  }

  /**
   * 体の前に透明なパネルを出して、指でちょんちょん押しつづける（on が false でしまう）。裏操作モードで AI に任せているあいだ（#187）。
   * 指がパネルに届くたびに onPoke を呼ぶ
   */
  panel(on: boolean, onPoke?: () => void) {
    this.panelOn = on;
    this.onPanelPoke = onPoke;
    this.panelNext = on ? PANEL_READY : 0;
  }

  /** パネルが見えている度合い（0〜1） */
  get panelAmount(): number {
    return this.panelShown;
  }

  /** その場で小さくはねる */
  hop() {
    this.startMotion(undefined, () => {
      this.hopT = 0;
    });
  }

  /**
   * その場でジャンプする（かがむ → 跳ぶ → 着地してひざを曲げる → 立つ）。立ったら onDone(false) を呼ぶ。
   * 終わる前に次の jump が来たら、前のジャンプは onDone(true) で終わる
   */
  jump(onDone?: (interrupted: boolean) => void) {
    this.startMotion(onDone, () => {
      this.jumping = { t: 0, air: JUMP_AIR, onDone };
    });
  }

  /** 立っている高さ（足もと。ウィンドウの上からの CSS ピクセル）。床より下にはならない */
  get groundY(): number {
    return Math.min(this.ground ?? this.stage.floorY, this.stage.floorY);
  }

  /**
   * 画面の中の (x, y) へ移動する：いまの高さのまま x の真下（真上）まで歩き、y の高さへ跳び移る（上へも下へも）。
   * y は足もとの高さ（ウィンドウの上からの CSS ピクセル）。床より下なら床に下りる。着いて立ったら onDone(false)。
   * 着く前に次の moveTo・walkTo・jump が来たら、onDone(true)
   */
  moveTo(x: number, y: number, onDone?: (interrupted: boolean) => void) {
    const leap = () => {
      const from = this.groundY;
      // 頭が画面の上に出ない高さまで
      const to = clamp(y, this.body.height * PX_PER_METER + 10, this.stage.floorY);
      if (Math.abs(to - from) < 4) {
        onDone?.(false);
        return;
      }
      const meters = Math.abs(to - from) / PX_PER_METER;
      this.jumping = { t: 0, fromY: from, toY: to, air: JUMP_AIR + 0.2 * Math.sqrt(meters), onDone };
    };
    this.walkTo(x, (interrupted) => (interrupted ? onDone?.(true) : leap()));
  }

  /** つかまれているか。このあいだは、NEMU. の外でもクリックを受け取る（つかんだまま動かすため） */
  get holding(): boolean {
    return this.drag !== null;
  }

  /** Ctrl＋ドラッグで回しているか。このあいだも、NEMU. の外でクリックを受け取る（回し続けるため） */
  get spinning(): boolean {
    return this.spinDrag !== null;
  }

  /** 回し始める。x はカーソルの横の位置（CSS ピクセル） */
  startSpin(x: number) {
    this.spinDrag = { lastX: x, moved: 0 };
    this.spinBack = false;
  }

  /** 回しているあいだ、カーソルの横の位置に合わせて回す（右へ動かすと、体の正面が右へ回る） */
  spinTo(x: number) {
    const d = this.spinDrag;
    if (!d) return;
    const dx = x - d.lastX;
    d.lastX = x;
    d.moved += Math.abs(dx);
    this.spin += dx * SPIN_PER_PX;
  }

  /** 回すのをやめる。動かしていなければ（Ctrl＋クリック）正面へ戻す */
  endSpin() {
    const d = this.spinDrag;
    this.spinDrag = null;
    if (d && d.moved < DRAG_START) this.resetSpin();
  }

  /** 回した向きを、近いほうから回って正面へゆっくり戻す */
  resetSpin() {
    this.spin = Math.atan2(Math.sin(this.spin), Math.cos(this.spin));
    this.spinBack = true;
  }

  /** (x, y)（CSS ピクセル）で NEMU. をつかむ。空中なら、表示されている高さで受け止める */
  grab(x: number, y: number) {
    if (this.drag) return;
    this.idleClock.wake(true);
    const originalGround = this.ground;
    this.ground = this.groundY - Math.max(0, this.lift) * PX_PER_METER;
    const notify = this.interruptMotion(true);
    this.atHome = false;
    this.drag = { offX: x - this.x, offY: y - this.groundY, moved: 0, originalGround };
    notify();
  }

  /** つかんだまま (x, y) へ動かす。動かした量（CSS ピクセル）を返す */
  dragTo(x: number, y: number): number {
    const d = this.drag;
    if (!d) return 0;
    const nx = this.clampX(x - d.offX);
    const ny = Math.min(Math.max(y - d.offY, this.body.height * PX_PER_METER), this.stage.floorY);
    d.moved += Math.hypot(nx - this.x, ny - this.groundY);
    this.x = nx;
    this.ground = ny;
    return d.moved;
  }

  /** はなす。はなした高さに立つ（床の近くなら床に下りる）。動かしていなければ false（クリックだった） */
  letGo(): boolean {
    const d = this.drag;
    if (!d) return false;
    this.drag = null;
    this.held = 0;
    if (d.moved < DRAG_START) {
      this.ground = d.originalGround;
      this.beginTransition();
      return false;
    }
    if (this.stage.floorY - this.groundY < 12) this.ground = null;
    this.beginTransition();
    // 着地して、ひざで受けとめる
    this.jumping = { t: JUMP_CROUCH + JUMP_AIR, air: JUMP_AIR };
    return true;
  }

  /**
   * seconds 秒しゃがんで、立ち上がる。立ったら onDone(false) を呼ぶ。
   * 終わる前に次の crouch が来たら、前のしゃがむは onDone(true) で終わり、しゃがんだまま次の長さだけ続ける
   */
  crouch(seconds = CROUCH_HOLD, onDone?: (interrupted: boolean) => void) {
    const c = this.crouching;
    // しゃがんでいる途中なら、下がる動きをやり直さない
    const t = c ? Math.min(c.t, CROUCH_DOWN) : 0;
    this.startMotion(onDone, () => {
      this.crouching = { t, hold: Math.max(0, seconds), onDone };
    });
  }

  setEmotion(emotion: Emotion) {
    this.emotion = emotion;
  }

  /** 指示が来た。待機の動きをすぐやめ、待ち時間を 0 に戻す */
  wake() {
    this.idleClock.wake();
  }

  /** 確かめるため：待機の動き act を今すぐ見せる。省くと、待ち時間を次の段階まで飛ばす */
  playIdle(act?: IdleAct) {
    this.idleClock.play(act);
  }

  /** いまの待機の動き（居眠りの「Zzz」を出すのに使う） */
  get idleMotion(): IdleMotion | null {
    return this.idle;
  }

  /** いま何をしているか（#163）。体ぜんたいのゆれで見せる（キャラによらない）。頭の上の印は main.ts の StateMark */
  setState(state: AgentState) {
    if (state === this.state) return;
    this.state = state;
    this.stateT = 0;
    if (state === "done" && !this.busy) this.hop();
  }

  /**
   * 状態ごとの、体ぜんたいのゆれ（足もとを軸に傾ける・小さくはねる）。
   * ほかの動きをしているあいだは、押す場所がずれないように、ゆれを止める
   */
  private updateState(dt: number, busy: boolean) {
    this.stateT += dt;
    const target = busy || this.state === "idle" ? 0 : 1;
    this.stateAmount += (target - this.stateAmount) * Math.min(1, dt * 4);
    const a = this.stateAmount;
    const t = this.stateT;
    let lean = 0; // 前（画面のこちら）へ傾ける。マイナスでうしろへ
    let tilt = 0; // 横へ傾ける
    let bob = 0; // はねる高さ（メートル）
    switch (this.state) {
      case "thinking": // 首をかしげるように、ゆっくり左右へ
        tilt = Math.sin(t * 1.4) * 0.07;
        break;
      case "working": // せかせかと小さくはねる
        bob = Math.abs(Math.sin(t * 7)) * 0.025;
        tilt = Math.sin(t * 3.5) * 0.015;
        break;
      case "waiting": // こちらをのぞきこむように前へ。ときどき左右に
        lean = 0.1 + Math.sin(t * 2) * 0.02;
        tilt = Math.sin(t * 0.9) * 0.03;
        break;
      case "trouble": // しょんぼりうしろへ、小さくふるえる
        lean = -0.06;
        tilt = Math.sin(t * 22) * 0.01;
        break;
      case "done":
      case "idle":
        break;
    }
    this.root.rotation.set(lean * a, 0, tilt * a);
    return bob * a;
  }

  update(dt: number) {
    this.time += dt;
    const before = this.x;
    this.updateSpin(dt);

    if (this.walk) {
      const w = this.walk;
      w.t += dt;
      const k = Math.min(w.t / w.time, 1);
      this.x = w.from + (w.to - w.from) * (k * k * (3 - 2 * k)); // 動き始めと止まる前をゆっくりに
      if (k >= 1) {
        this.walk = null;
        w.onArrive?.(false);
      }
    } else if (this.atHome) {
      this.x = Math.max(this.stage.width - 200, this.stage.width / 2);
    }
    this.updateFollow(dt);
    this.updateDodge(dt);
    this.x = this.clampX(this.x);

    // ---- いま何をしているかを決めて、キャラの体に見せ方を任せる ----
    const moved = this.x - before;
    this.lift = 0;
    // カーソルになって浮く
    this.lift += this.floatLift;
    this.updateCrouch(dt);
    const jump = this.updateJump(dt);
    const leap = this.press?.style ? this.updateLeap(dt) : null;
    const low = this.press?.low ? this.updateLow(dt) : null;
    const press = this.press?.style || this.press?.low ? null : this.updatePress(dt);
    const scroll = this.updateScroll(dt);
    this.updatePanel(dt);
    const tap = this.updateTap(dt);
    const typing = this.updateTyping(dt);
    let hop = 0;
    if (this.hopT >= 0) {
      this.hopT += dt;
      hop = Math.max(0, Math.sin((this.hopT / HOP_TIME) * Math.PI)) * HOP_HEIGHT;
      if (this.hopT > HOP_TIME) this.hopT = -1;
    }
    // ほかの動きをしていなければ、待機の動きをする。何か始まったら、すぐやめる（重ねない。#146）
    const idleBusy =
      this.busy ||
      this.talking ||
      this.hopT >= 0 ||
      this.dodge !== null ||
      this.floating > 0.01 ||
      this.chase.phase !== "idle" ||
      Math.abs(moved) > 0.01;
    const idlePose = this.idleClock.update(dt, idleBusy, this.body.idleActs);
    this.idle = this.commandActive || this.drag ? null : idlePose;
    // 立って待っている度合い。止まって少ししてからゆっくり上がり、何か始まったらすぐ下がる
    if (idleBusy) this.rest = Math.max(0, this.rest - dt / REST_OUT);
    else if (this.idleClock.idleFor > REST_DELAY) this.rest = Math.min(1, this.rest + dt / REST_IN);
    const c = this.cursor;
    const idle = this.idle;
    // きょろきょろの途中で、ときどきカーソルをちらっと見る
    const glance = c && idle?.act === "look" && idle.side > 0 && idle.t > idle.time * 0.4 && idle.t < idle.time * 0.62;
    const m: Motion = {
      dt,
      time: this.time,
      // 浮いて動くとき・つかまれているとき・とびおりているときは、足を運ばない
      stride: this.floating > 0.3 || this.drag || low?.drop ? 0 : moved,
      moved,
      lift: this.lift,
      hop,
      floating: this.floating,
      floatLift: this.floatLift,
      held: this.held,
      crouch: this.crouchAmount,
      jump,
      press,
      leap,
      low,
      tap,
      typing,
      scroll,
      look:
        c && !this.drag && !this.commandActive &&
          (this.follow === "chase" || (this.dodge && this.dodge.phase !== "rest") || glance)
          ? { x: c.x, y: c.y, feetX: this.x, groundY: this.groundY }
          : this.gaze
            ? { ...this.gaze, feetX: this.x, groundY: this.groundY, screen: true }
            : null,
      emotion: this.emotion,
      idle,
      rest: this.rest,
      spin: this.spin,
    };
    const busy =
      !!(this.walk || jump || press || leap || low || tap || typing || scroll || hop) ||
      this.held > 0.01 ||
      this.floating > 0.01 ||
      this.crouchAmount > 0.01;
    const stateBob = this.updateState(dt, busy);
    const body = this.body;
    body.pose(m);
    this.lift = this.lift + body.rise + hop + stateBob;

    const feet = this.stage.toWorld(this.x, this.groundY);
    const { x: lastX, y: lastY } = this.root.position;
    let offsetY = this.lift - body.drop;
    const transition = this.transition;
    if (transition) {
      transition.elapsed += dt;
      const k = smooth(transition.elapsed / TRANSITION_TIME);
      const heightK = smooth(transition.elapsed / transition.heightTime);
      offsetY = THREE.MathUtils.lerp(transition.offsetY, offsetY, heightK);
      for (const { object, position, rotation, scale } of transition.pose) {
        object.position.lerp(position, 1 - k);
        object.quaternion.slerp(rotation, 1 - k);
        object.scale.lerp(scale, 1 - k);
      }
      if (heightK === 1) this.transition = null;
    }
    this.lift = offsetY + body.drop;
    this.root.position.set(feet.x, feet.y + offsetY, 0);
    this.root.rotation.y = this.spin;
    body.settle(m, this.root.position.x - lastX, this.root.position.y - lastY, offsetY);
    const pointing = this.tapping;
    if (pointing?.target && !pointing.touched && pointing.t >= POINT_CONTACT) {
      pointing.touched = true;
      pointing.onTouch?.();
    }
  }

  /**
   * 使う人が回した向きを戻すか決める。Ctrl＋クリックのほか、NEMU. が自分で動き出したら（歩く・押す・跳ぶなど）正面へ戻す。
   * 回したまま歩くと横歩きに見えるのと、押す場所に手が届かなくなるため。つかんで動かすだけなら、回したままにする
   */
  private updateSpin(dt: number) {
    if (this.spinDrag) return;
    const busy =
      this.walk ||
      this.jumping ||
      this.press ||
      this.tapping ||
      this.scrolling ||
      this.typing ||
      this.crouching ||
      this.dodge ||
      this.chase.phase !== "idle" ||
      this.floating > 0.01;
    if (busy && this.spin !== 0 && !this.spinBack) this.resetSpin();
    if (!this.spinBack) return;
    this.spin += (0 - this.spin) * Math.min(1, dt * SPIN_RETURN);
    if (Math.abs(this.spin) < 0.002) {
      this.spin = 0;
      this.spinBack = false;
    }
  }

  /** マウスカーソルを追いかける・カーソルになる。動く場所を決める（見せ方はキャラの体） */
  private updateFollow(dt: number) {
    // つかまれているときは、ほかのことをしない
    this.held += ((this.drag ? 1 : 0) - this.held) * Math.min(1, dt * 10);
    if (this.drag) return;
    const c = this.cursor;
    const become = this.follow === "become" && c !== null && !this.commandActive;
    this.floating += ((become ? 1 : 0) - this.floating) * Math.min(1, dt * 6);
    if (this.floating < 0.01) this.floating = 0;

    if (become) {
      // キャラの体の pointer（人型なら、右腕を左上へ伸ばした指先）がカーソルにくる場所へ、浮かんでいく
      const tx = c.x - this.body.pointer.x * PX_PER_METER;
      const feetY = c.y + this.body.pointer.y * PX_PER_METER;
      const lift = Math.max(0, (this.groundY - feetY) / PX_PER_METER);
      const k = Math.min(1, dt * FLOAT_FOLLOW);
      this.x += (tx - this.x) * k;
      this.floatLift += (lift - this.floatLift) * k;
      return;
    }
    // 下りる
    this.floatLift += (0 - this.floatLift) * Math.min(1, dt * 4);

    // ドラッグしているあいだは、追いかけない（よけるほうを優先する）
    if (this.follow === "chase" && c && !this.commandActive && !this.outsideDrag && !this.dodge) {
      this.updateChase(c.x, dt);
    } else {
      this.chase = { phase: "idle", v: 0, t: 0 };
    }
  }

  /**
   * ドラッグしているカーソルが近づいたら、気づいて（そちらを見て）から、カーソルと反対の横へ歩いてよける。
   * 反対側に場所がなければ、カーソルの向こう側へ回る。ほかの動きをしているあいだはよけない
   */
  private updateDodge(dt: number) {
    const d = this.dodge;
    if (d) {
      d.t += dt;
      if (d.phase === "notice" && d.t >= DODGE_NOTICE) {
        d.phase = "walk";
        d.t = 0;
        const time = Math.max(0.3, Math.abs(d.to - this.x) / DODGE_SPEED);
        this.walk = {
          from: this.x,
          to: d.to,
          t: 0,
          time,
          dodge: true,
          onArrive: (interrupted) => {
            if (this.dodge !== d) return;
            this.dodge = interrupted ? null : { phase: "rest", t: 0, to: d.to };
          },
        };
      } else if (d.phase === "rest" && d.t >= DODGE_REST) {
        this.dodge = null;
      }
      return;
    }
    const c = this.cursor;
    if (!this.outsideDrag || !c || this.busy) return;
    const near =
      Math.abs(c.x - this.x) < DODGE_NEAR && c.y > this.headY - DODGE_ABOVE && c.y < this.groundY + 20;
    if (!near) return;
    // カーソルと反対の横へ。場所が足りなければ、カーソルの向こう側へ
    const side = c.x > this.x ? -1 : 1;
    let to = this.clampX(c.x + side * DODGE_CLEAR);
    if (Math.abs(to - c.x) < DODGE_CLEAR * 0.7) to = this.clampX(c.x - side * DODGE_CLEAR);
    this.atHome = false;
    this.chase = { phase: "idle", v: 0, t: 0 };
    this.dodge = { phase: "notice", t: 0, to };
  }

  /** ほかの指示の動きをしているか。このあいだは、よけない */
  private get busy(): boolean {
    return this.drag !== null || this.follow === "become" || this.walk !== null || this.commandActive;
  }

  private get commandActive(): boolean {
    return (
      (this.walk !== null && !this.walk.dodge) ||
      this.press !== null ||
      this.typing !== null ||
      this.scrolling !== null ||
      this.tapping !== null ||
      this.jumping !== null ||
      this.crouching !== null ||
      this.hopT >= 0
    );
  }

  /**
   * カーソルを追いかける。速さを持って動かし、加速 → 上限の速さ → 減速 → 手前で立ち止まる → ゆっくり寄る、の順に近づく。
   * カーソルが途中で動いても、いまの速さを引き継いで行き先を変える
   */
  private updateChase(cx: number, dt: number) {
    const ch = this.chase;
    const dist = Math.abs(cx - this.x);
    // 立ち止まる場所より十分遠くへカーソルが離れたら、もう一度大きく近づく
    const far = dist > CHASE_PAUSE + 60;
    switch (ch.phase) {
      case "idle":
        if (dist > CHASE_START) ch.phase = far ? "approach" : "creep";
        break;
      case "pause":
        ch.t += dt;
        if (far) ch.phase = "approach";
        else if (ch.t >= CHASE_PAUSE_TIME) ch.phase = dist > CHASE_STOP + 4 ? "creep" : "idle";
        break;
      case "creep":
        if (far) ch.phase = "approach";
        break;
    }
    if (ch.phase === "idle" || ch.phase === "pause") {
      this.chaseStep(this.x, 0, dt);
      return;
    }
    const gap = ch.phase === "approach" ? CHASE_PAUSE : CHASE_STOP;
    // カーソルのほうから近づいてきて、もう止まる距離より近いなら、後ずさりせずにその場で止まる
    const to = dist <= gap ? this.x : this.clampX(cx - Math.sign(cx - this.x) * gap);
    const left = this.chaseStep(to, ch.phase === "approach" ? WALK_SPEED : CHASE_CREEP, dt);
    if (left < 2 && Math.abs(ch.v) < 40) {
      ch.v = 0;
      if (ch.phase === "approach") {
        ch.phase = "pause";
        ch.t = 0;
      } else {
        ch.phase = "idle";
      }
    }
  }

  /**
   * to へ向けて、上限 max の速さで1コマ動く。止まるまでに要る距離を見て、行きすぎないように早めに減速する。
   * 残りの距離（CSS ピクセル）を返す
   */
  private chaseStep(to: number, max: number, dt: number): number {
    const ch = this.chase;
    const d = to - this.x;
    // 残りの距離で止まれる速さ（v² = 2 a d）より速くならないようにする
    const want = Math.sign(d) * Math.min(max, Math.sqrt(2 * CHASE_DECEL * Math.abs(d)));
    const speedUp = Math.abs(want) > Math.abs(ch.v) && Math.sign(want) === Math.sign(ch.v || want);
    const rate = (speedUp ? CHASE_ACCEL : CHASE_DECEL) * dt;
    ch.v += clamp(want - ch.v, -rate, rate);
    let step = ch.v * dt;
    // 近いときは、行きすぎないように残りの距離で止める
    if (Math.sign(step) === Math.sign(d) && Math.abs(step) > Math.abs(d)) {
      step = d;
      ch.v = 0;
    }
    this.x = this.clampX(this.x + step);
    if (ch.v !== 0 && this.clampX(this.x + Math.sign(ch.v)) === this.x) ch.v = 0; // 画面の端で止まった
    this.atHome = false;
    return Math.abs(to - this.x);
  }

  /** しゃがむ動き。しゃがんでいる度合い（crouchAmount）を進める */
  private updateCrouch(dt: number) {
    const c = this.crouching;
    if (c) {
      c.t += dt;
      let target: number;
      const up = c.t - CROUCH_DOWN - c.hold; // 立ち上がり始めてからの時間
      if (up < 0) {
        target = Math.min(1, c.t / CROUCH_DOWN);
      } else {
        target = Math.max(0, 1 - up / CROUCH_UP);
        if (up >= CROUCH_UP) {
          this.crouching = null;
          c.onDone?.(false);
        }
      }
      this.crouchAmount = target * target * (3 - 2 * target);
    }
  }

  /** ジャンプ：かがむ → 跳ぶ → 着地してひざで受けとめる → 立つ。跳んでいる高さと、別の高さへ跳び移るときの足もとを進める */
  private updateJump(dt: number): Motion["jump"] {
    const j = this.jumping;
    if (!j) return null;
    j.t += dt;
    if (j.t < JUMP_CROUCH) return { phase: "crouch", k: j.t / JUMP_CROUCH };
    if (j.t < JUMP_CROUCH + j.air) {
      // 跳ぶ。放物線で上がって下りる。別の高さへ跳び移るときは、足もとの高さも移していく
      const k = (j.t - JUMP_CROUCH) / j.air;
      if (j.fromY !== undefined && j.toY !== undefined) {
        const e = k * k * (3 - 2 * k);
        this.ground = j.fromY + (j.toY - j.fromY) * e;
        this.lift += 4 * (JUMP_HEIGHT * 0.6) * k * (1 - k);
      } else {
        this.lift += 4 * JUMP_HEIGHT * k * (1 - k);
      }
      return { phase: "air", k };
    }
    // 着地して、ひざで受けとめてから立つ
    if (j.toY !== undefined) {
      this.ground = j.toY >= this.stage.floorY - 1 ? null : j.toY;
      j.fromY = j.toY = undefined;
    }
    const k = Math.min(1, (j.t - JUMP_CROUCH - j.air) / JUMP_LAND);
    if (k >= 1) {
      this.jumping = null;
      j.onDone?.(false);
      return null;
    }
    return { phase: "land", k };
  }

  /**
   * 押す動きを進め、届かない高さなら跳ぶ分を lift に足す。
   * 動きの形は #85 のモック（desktop-motion.mjs）と同じ：伸ばすときは速く始まってゆっくり届き、戻るときはその逆
   */
  private updatePress(dt: number): Motion["press"] {
    const p = this.press;
    if (!p) {
      this.reach = 0;
      return null;
    }
    p.t += dt;
    if (p.phase === "rise") {
      const k = Math.min(p.t / PRESS_RISE, 1);
      this.reach = 1 - (1 - k) ** 2;
      if (k >= 1) {
        p.phase = "hold";
        p.t = 0;
        p.onTouch?.();
      }
    } else if (p.phase === "hold") {
      this.reach = 1;
      if ((p.released && p.t >= PRESS_HOLD_MIN) || p.t >= PRESS_HOLD_MAX) {
        p.phase = "land";
        p.t = 0;
      }
    } else {
      const k = Math.min(p.t / PRESS_LAND, 1);
      this.reach = 1 - k * k;
      if (k >= 1) {
        this.press = null;
        this.reach = 0;
        p.onDone?.(false);
        return null;
      }
    }

    // 押す場所の床からの高さ（メートル）。キャラが跳ばずに押せる高さ（reach）より上なら、足りない分だけ跳ぶ
    const above = (this.groundY - p.y) / PX_PER_METER;
    const jump = Math.max(0, above - this.body.reach);
    this.lift += jump * this.reach;
    return { k: this.reach, dx: (p.x - this.x) / PX_PER_METER, above };
  }

  /**
   * 後ろを向いてジャンプで押す動きを、時間割で進める。跳ぶ高さは、いちばん高いところで指先が押す場所に届く高さ。
   * 跳ぶ・落ちるは重力のとおり（上がるほど遅くなり、いちばん上で一瞬止まって見える）。いちばん高いところで onTouch
   */
  private updateLeap(dt: number): Motion["leap"] {
    const p = this.press!;
    const style = p.style!;
    p.t += dt;
    // いちばん高いところで、まっすぐ上へ伸ばした指先が、押す場所にちょうど届く高さだけ跳ぶ
    const height = Math.max(LEAP_MIN, this.leapNeed(p.y));
    const rise = Math.sqrt((2 * height) / GRAVITY); // 跳び上がってから、いちばん上までの時間
    // 時間割：後ろを向く → （背伸び）→ かがむ → 床をける → 跳ぶ（上がって落ちる）→ 着地 → 向き直る
    const plan: [Leap["phase"], number][] = [
      ["turn", LEAP_TURN],
      ...(style === "stretch"
        ? ([
            ["reach", LEAP_REACH],
            ["tiptoe", POP_COUNT * POP_TIME],
            ["giveup", LEAP_GIVEUP],
          ] as [Leap["phase"], number][])
        : []),
      ["crouch", LEAP_CROUCH[style]],
      ["push", LEAP_PUSH[style]],
      ["air", rise * 2],
      ["land", LEAP_LAND[style]],
      ["turnBack", LEAP_TURN],
    ];
    let t = p.t;
    for (const [phase, time] of plan) {
      if (t < time) {
        const k = t / time;
        let pop = 0;
        if (phase === "tiptoe") {
          // 1 回のつま先立ち：はじめの 2 割ですばやく上がり、少しこらえてから下りて、ひと息つく
          const u = (t % POP_TIME) / POP_TIME;
          pop =
            u < 0.2
              ? Math.sin((u / 0.2) * (Math.PI / 2))
              : u < 0.5
                ? 1
                : u < 0.8
                  ? Math.cos(((u - 0.5) / 0.3) * (Math.PI / 2))
                  : 0;
          this.lift += POP_RISE * pop;
        }
        if (phase === "air") {
          // 放物線：u は 0（跳んだ）〜 0.5（いちばん上）〜 1（着地）
          const u = k;
          this.lift += height * 4 * u * (1 - u);
          if (u >= 0.5 && !p.touched) {
            p.touched = true;
            p.onTouch?.();
          }
        }
        this.reach = 1;
        return { style, phase, k, pop, height };
      }
      t -= time;
    }
    // 終わった
    if (!p.touched) p.onTouch?.();
    this.press = null;
    this.gaze = null;
    this.reach = 0;
    p.onDone?.(false);
    return null;
  }

  /** 腕をまっすぐ上へ伸ばしたまま、y（CSS ピクセル）に指先が届くために、いま立っているところから跳ぶ高さ（メートル。マイナスなら跳ばなくても届く） */
  private leapNeed(y: number): number {
    return (this.groundY - y) / PX_PER_METER - (this.body.leapReach ?? this.body.reach);
  }

  /**
   * 見本で押す場所（CSS ピクセル）：画面のまん中の、いま立っているところから手が届かない高さ。
   * 床からではなく足もとから測るので、高いところに立っているときは、画面の上の外になることがある
   */
  samplePress(style: PressStyle): { x: number; y: number } {
    const reach = this.body.leapReach ?? this.body.reach;
    return { x: this.stage.width / 2, y: this.groundY - (reach + SAMPLE_ABOVE[style]) * PX_PER_METER };
  }

  /**
   * 見本で低いところを押す場所（CSS ピクセル）：いま立っているところの横（画面のまん中の側）の、how の動きになる高さ。
   * 足もとから測る。腹ばいの見本は、足もとの下に画面がなければ（床にいて、タスクバーが低いとき）、画面の下の端まで
   */
  sampleLow(how: LowSample): { x: number; y: number } {
    const reach = this.body.low;
    const side = this.x < this.stage.width / 2 ? 1 : -1;
    const x = this.x + side * SAMPLE_LOW_AWAY;
    const [near, far] = reach?.edgeReach ?? [0.2, 0.3];
    if (how === "squat") {
      const [min, hand] = reach ? [reach.squatMin, reach.hand] : [0.2, 0.7];
      return { x, y: this.groundY - (min + 0.16 * (hand - min)) * PX_PER_METER };
    }
    if (how === "prone") {
      const room = this.stage.height - this.groundY - 8;
      return { x, y: this.groundY + clamp(((near + far) / 2) * PX_PER_METER, 2, Math.max(2, room)) };
    }
    return { x, y: this.groundY + (far + SAMPLE_DROP_BELOW) * PX_PER_METER };
  }

  /**
   * とびおりる見本の前に、先に移る場所（CSS ピクセル。moveTo に渡す）。いま立っているところから、落ちながら押せるなら null。
   * 落ちながら押すには、押す場所（sampleLow）が、床から手の届く高さより上にあるだけの高さが要る
   */
  sampleLowStart(how: LowSample): { x: number; y: number } | null {
    if (how !== "drop") return null;
    const reach = this.body.low;
    const need = ((reach?.edgeReach[1] ?? 0.3) + SAMPLE_DROP_BELOW + (reach?.dropMin ?? 0.9) + 0.2) * PX_PER_METER;
    return this.stage.floorY - this.groundY >= need ? null : { x: this.x, y: this.stage.floorY - need - 40 };
  }

  /**
   * 低いところを押す。押す場所の高さで、動きを選ぶ：
   * - しゃがんで指先が届く高さ：押す場所の横にしゃがんで、指先で押す
   * - それより低い（足もとより下など）：腹ばいになって、手を下へ伸ばす。届かなければ、とびおりて、落ちながら押す
   *   （床に立っていて、とびおりる先がないときは、いっぱいにのりだして押す）
   * 終わり方は pressAt と同じ：手が届いたら onTouch、release まで押したまま（落ちながら押すときは待たない）、立ったら onDone(false)
   */
  private pressLow(
    reach: LowReach,
    x: number,
    y: number,
    onTouch?: () => void,
    onDone?: (interrupted: boolean) => void,
    id?: number,
  ) {
    const above = (this.groundY - y) / PX_PER_METER;
    const kind = above >= reach.squatMin ? "squat" : "edge";
    const [near, far] = reach.edgeReach;
    // 腹ばいで届くまでに、のりだす度合い。いっぱいにのりだしても届かなければ、とびおりる
    const lean = clamp((-above - near) / Math.max(0.01, far - near), 0, 1);
    const reachable = -above <= far;
    const canDrop = (this.stage.floorY - this.groundY) / PX_PER_METER >= DROP_MIN;
    const drops = kind === "edge" && !reachable && canDrop;
    const away = (kind === "squat" ? reach.squatAt(above) : reach.edgeAt) * PX_PER_METER;
    // 押す場所の、いまいる側に立つ。画面の端で立てなければ（とびおりる先がなければ）、反対側
    const fits = (s: number) =>
      this.clampX(x - s * away) === x - s * away &&
      (!drops || this.clampX(x + s * (reach.dropAt * PX_PER_METER + 90)) === x + s * (reach.dropAt * PX_PER_METER + 90));
    let side: 1 | -1 = this.x <= x ? 1 : -1;
    if (!fits(side) && fits(-side)) side = -side as 1 | -1;

    let steps: LowPress["steps"];
    if (kind === "squat") {
      steps = [
        ["down", SQUAT_DOWN],
        ["poke", POKE_OUT],
        ["hold", null],
        ["back", POKE_BACK],
        ["up", SQUAT_UP],
      ];
    } else {
      const press: LowPress["steps"] = [
        ["hold", null],
        ["unreach", EDGE_BACK],
        ["getup", EDGE_GETUP],
        ["up", SQUAT_UP],
      ];
      steps = [
        ["kneel", EDGE_KNEEL],
        ["flop", EDGE_FLOP],
        ["reach", EDGE_REACH],
        ...(reachable
          ? lean <= LEAN_EASY
            ? press
            : ([["wave", EDGE_WAVE], ["lean", EDGE_LEAN], ...press] as LowPress["steps"])
          : drops
            ? ([
                ["strain", STRAIN_COUNT * STRAIN_TIME],
                ["unreach", EDGE_BACK],
                ["getup", EDGE_GETUP],
                ["ready", DROP_READY],
                ["air", 0],
                ["land", DROP_LAND],
              ] as LowPress["steps"])
            : ([["strain", STRAIN_COUNT * STRAIN_TIME], ["lean", EDGE_LEAN], ...press] as LowPress["steps"])),
      ];
    }
    const start = () => {
      this.press = {
        x,
        y,
        id,
        phase: "rise",
        t: 0,
        released: false,
        onTouch,
        onDone,
        low: { kind, side, steps, at: 0, t: 0, lean: reachable ? lean : 1 },
      };
    };
    this.gaze = null;
    const to = x - side * away;
    if (Math.abs(this.clampX(to) - this.x) > 4) {
      this.startWalk(to, (interrupted) => (interrupted ? onDone?.(true) : start()));
    } else {
      start();
    }
  }

  /** 低いところを押す動きを進める。段（steps）ごとに、体へ渡す度合いを決める。届いたら onTouch */
  private updateLow(dt: number): Motion["low"] {
    const p = this.press!;
    const lp = p.low!;
    const reach = this.body.low;
    if (!reach) {
      // 動きの途中で、この動きを持たない体に替わった：押したことにして終える
      if (!p.touched) p.onTouch?.();
      this.press = null;
      p.onDone?.(false);
      return null;
    }
    const touch = () => {
      if (p.touched) return;
      p.touched = true;
      p.onTouch?.();
    };
    lp.t += dt;
    // 段を進める。押したまま待つ段（hold）は、release が来るまで
    for (;;) {
      const step = lp.steps[lp.at];
      if (!step) break;
      const [name, time] = step;
      const done =
        time === null
          ? (p.released && lp.t >= PRESS_HOLD_MIN) || lp.t >= PRESS_HOLD_MAX
          : lp.t >= (name === "air" ? (lp.fall?.air ?? 0) : time);
      if (name === "air" && !lp.fall) break; // 落ちる時間は、跳ぶときに決める（下）
      if (!done) break;
      // 手が届く段の終わりで押す
      const next = lp.steps[lp.at + 1]?.[0];
      if (next === "hold") touch();
      if (time !== null) lp.t -= name === "air" ? (lp.fall?.air ?? 0) : time;
      else lp.t = 0;
      lp.at++;
    }
    const step = lp.steps[lp.at];
    if (!step) {
      this.press = null;
      if (!p.touched) {
        // とびおりたが、落ちながらは届かなかった：着地したところから、もう一度押す
        this.startPress(p.x, p.y, p.onTouch, p.onDone, undefined, p.id);
        return null;
      }
      p.onDone?.(false);
      return null;
    }
    const [name, time] = step;
    const k = time ? Math.min(1, lp.t / time) : 0;
    const low: Low = {
      kind: lp.kind,
      side: lp.side,
      dx: 0,
      above: 0,
      squat: 1,
      prone: lp.kind === "edge" ? 1 : 0,
      reach: 0,
      lean: 0,
      flutter: 0,
      drop: null,
    };
    switch (name) {
      case "down":
      case "kneel":
        low.squat = smooth(k);
        low.prone = 0;
        break;
      case "flop":
        low.prone = smooth(k);
        break;
      case "poke":
        low.reach = 1 - (1 - k) ** 2;
        break;
      case "reach":
        low.reach = smooth(k);
        // 少しのりだせば届くときは、手を伸ばしながらのりだす
        if (lp.steps[lp.at + 1]?.[0] === "hold") low.lean = lp.lean * smooth(k);
        break;
      case "wave":
        low.reach = 1;
        low.flutter = Math.min(1, k * 5, (1 - k) * 5);
        break;
      case "lean":
        low.reach = 1;
        low.lean = lp.lean * (1 - (1 - k) ** 2);
        break;
      case "hold":
        low.reach = 1;
        low.lean = lp.kind === "edge" ? lp.lean : 0;
        break;
      case "strain": {
        // ぐっとのりだす：はじめの 2 割ですばやく伸び、少しこらえてから戻って、ひと息つく（背伸びのつま先立ちと同じ間）
        const u = (lp.t % STRAIN_TIME) / STRAIN_TIME;
        low.reach = 1;
        low.flutter = 1;
        low.lean =
          u < 0.2
            ? Math.sin((u / 0.2) * (Math.PI / 2))
            : u < 0.5
              ? 1
              : u < 0.8
                ? Math.cos(((u - 0.5) / 0.3) * (Math.PI / 2))
                : 0;
        break;
      }
      case "back":
        low.reach = 1 - smooth(k);
        break;
      case "unreach":
        low.reach = 1 - smooth(k);
        low.lean = p.touched ? lp.lean * (1 - smooth(k)) : 0;
        break;
      case "getup":
        low.prone = 1 - smooth(k);
        break;
      case "up":
        // ぴょこんと立つ：立ち上がるはずみで、少し浮く
        low.squat = 1 - smooth(k);
        low.prone = 0;
        this.lift += SQUAT_POP * Math.sin(Math.PI * clamp((k - 0.5) / 0.5, 0, 1));
        break;
      case "ready":
        // ふちでかがむ：しゃがんだところから少し腰を上げて、跳ぶかまえ
        lp.kind = low.kind = "drop";
        low.prone = 0;
        low.squat = 1 - 0.5 * smooth(k);
        low.drop = { phase: "crouch", k, fall: 0 };
        break;
      case "air": {
        low.kind = "drop";
        low.prone = 0;
        low.squat = 0;
        const target = (this.stage.floorY - p.y) / PX_PER_METER; // 押す場所の、床からの高さ
        const within = reach.dropHand - reach.dropMin; // 押す場所が、肩から上下にこれだけの幅にあれば、手が届く
        // 腕がほぼ真横になったところ（押す場所が、肩のすぐ下）で押す。そこまで落ちる前に着地する高さなら、着地のすぐ前に押す
        const touchAt = Math.min(-DROP_TOUCH_BELOW, target - reach.dropHand - 0.02);
        if (!lp.fall) {
          // 跳ぶ瞬間に決める：床まで落ちる。押すときに、押す場所の向こう側の横（dropAt）にいるよう、横の速さを合わせる
          const height = (this.stage.floorY - this.groundY) / PX_PER_METER;
          const curve = fallCurve(height);
          const beside = p.x + lp.side * reach.dropAt * PX_PER_METER;
          let pass = 0;
          while (pass < curve.air && target - curve.lift(pass) - reach.dropHand < touchAt) pass += 0.005;
          lp.fall = { fromX: this.x, toX: beside, pass: Math.max(0.05, pass), height, ...curve };
          lp.t = 0;
          this.ground = null;
        }
        const f = lp.fall;
        const t = Math.min(lp.t, f.air);
        const airLift = f.lift(t);
        this.lift += airLift;
        // 横へは、押すところまで同じ速さで進み、そのあとは空気を受けて、ゆるむ
        const speed = (f.toX - f.fromX) / f.pass;
        this.x = this.clampX(
          t <= f.pass
            ? f.fromX + speed * t
            : f.toX + speed * DROP_DRIFT * (1 - Math.exp(-(t - f.pass) / DROP_DRIFT)),
        );
        // 落ちながら、近づく押す場所へ腕を向けていき、腕が真横になったところで押す。通りすぎたら、腕を戻す
        const over = target - airLift - reach.dropHand; // 押す場所が、肩よりどれだけ上か
        if (target >= reach.dropMin) {
          if (over >= touchAt) touch();
          low.reach = smooth(clamp(over < 0 ? 1 - (-over - within) / 0.5 : 1 - (over - within * 0.6) / 0.2, 0, 1));
        }
        low.drop = { phase: "air", k: f.air > 0 ? t / f.air : 1, fall: f.height };
        break;
      }
      case "land":
        low.kind = "drop";
        low.prone = 0;
        low.squat = 0;
        low.drop = { phase: "land", k, fall: lp.fall?.height ?? 0 };
        break;
    }
    low.dx = (p.x - this.x) / PX_PER_METER;
    // 足場からの高さ（落ちているあいだの足場は床。体は lift のぶん、その上にいる）
    low.above = (this.groundY - p.y) / PX_PER_METER;
    return low;
  }

  /** ポチの動きを進める。手がいちばん出たときに onTouch を呼ぶ */
  private updateTap(dt: number): Motion["tap"] {
    const p = this.tapping;
    if (!p) return null;
    p.t += dt;
    if (p.target) {
      // 必ず指さしが完成したフレームを描いてから通知し、実クリックは release まで待つ。
      if (!p.touched || (p.action && !p.action.released)) p.t = Math.min(p.t, POINT_CONTACT);
      const withdraw = (p.t - POINT_CONTACT - TAP_HOLD) / POINT_RETURN_TIME_SCALE;
      if (withdraw >= POINT_RETURN_TURN + POINT_TURN) {
        this.tapping = null;
        p.onDone?.(false);
        return null;
      }
      const returning = 1 - easeClick(withdraw / POINT_WITHDRAW);
      const progress = (p.t - POINT_REACH) / (POINT_CONTACT - POINT_REACH);
      const turn = easeClick(p.t / POINT_TURN) * (1 - easeClick((withdraw - POINT_RETURN_TURN) / POINT_TURN));
      const S = POINT_STAGES;
      const stage = ([from, to]: readonly [number, number]) => easeClick((progress - from) / (to - from));
      return {
        k: stage(S.raise) * returning,
        point: {
          dx: (p.target.x - this.x) / PX_PER_METER,
          above: (this.groundY - p.target.y) / PX_PER_METER,
          side: p.target.side,
          turn,
          weight: stage([0.2, 1]) * returning,
          finger: stage(S.shape) * returning,
          elbow: stage(S.raise) * (1 - (1 - POINT_ELBOW_KEEP) * stage(S.tuck)) * returning,
          indexBend: stage(S.hook) * (1 - stage(S.poke)) * returning,
          // 人差し指を曲げてから、右腕は NEMU. から指先を見て反時計回りに回し、そのあと伸ばして押す。
          roll: stage(S.roll),
          // 人差し指を曲げて前腕を回すあいだ、手を少し引いてから伸ばす
          // 押す場所へは、終わりぎわまで速さを残して届かせる（そっと置かず、ポチッと押す）
          extend: easeClick(clamp((progress - S.extend[0]) / (S.extend[1] - S.extend[0]), 0, 1) ** POINT_SNAP) -
            POINT_WINDUP * Math.sin(Math.PI * clamp((progress - S.hook[0]) / (S.extend[0] + 0.12 - S.hook[0]), 0, 1)),
        },
      };
    }
    let k: number; // 手が出ている度合い
    if (p.t < TAP_OUT) {
      k = 1 - (1 - p.t / TAP_OUT) ** 2;
    } else if (p.t < TAP_OUT + TAP_HOLD) {
      k = 1;
      if (!p.touched) {
        p.touched = true;
        p.onTouch?.();
      }
    } else {
      const b = Math.min(1, (p.t - TAP_OUT - TAP_HOLD) / TAP_BACK);
      k = 1 - b * b;
      if (b >= 1) {
        this.tapping = null;
        p.onDone?.(false);
        return null;
      }
    }
    return { k };
  }

  /**
   * パネルを出す・しまう。出しているあいだは、ほかのことをしていなければ、ときどき指で押す（2回続けて押すこともある）。
   * 押すのは体の前を押すポチ（tap）と同じ動き
   */
  private updatePanel(dt: number) {
    const want = this.panelOn && !this.walk && !this.press && !this.drag && !this.scrolling ? 1 : 0;
    this.panelShown += (want - this.panelShown) * Math.min(1, dt * 6);
    if (!this.panelOn || want === 0 || this.tapping || this.typing) return;
    this.panelNext -= dt;
    if (this.panelNext > 0) return;
    this.panelNext = Math.random() < 0.35 ? 0.04 : 0.35 + Math.random() * 0.8;
    this.tapInFront(() => this.onPanelPoke?.());
  }

  /** タイピングを進める。1文字打つたびに onKey を呼ぶ */
  private updateTyping(dt: number): Motion["typing"] {
    const p = this.typing;
    if (!p) return null;
    p.t += dt;
    const chars = [...p.text];
    if (p.shown < chars.length && p.t >= p.next) {
      p.shown++;
      p.hand = 1 - p.hand;
      p.lastKey = p.t;
      p.next = p.t + KEY_INTERVAL * (0.7 + Math.random() * 0.6);
      p.onKey?.(chars.slice(0, p.shown).join(""));
    }
    // 打ち終わったら（最後の文字から1文字分たったら）、手を戻す
    const back = p.shown >= chars.length ? (p.t - p.next) / TYPE_READY : 0;
    if (back >= 1) {
      this.typing = null;
      p.onDone?.(false);
      return null;
    }
    const k = Math.min(1, p.t / TYPE_READY, 1 - Math.max(0, back));
    return { k, hand: p.hand, sinceKey: p.t - p.lastKey };
  }

  /**
   * スクロールを進める。1回のあいだ：はじめの 6 割で力をこめて動かし（だんだん速く、最後はゆっくり）、残りでつかみ直しに戻る。
   * 後ろを向くあいだ（SCROLL_TURN_TIME）は、つかむ前の構えのまま
   */
  private updateScroll(dt: number): Motion["scroll"] {
    const s = this.scrolling;
    if (!s) return null;
    s.t += dt;
    if (s.t >= s.time) {
      this.scrolling = null;
      s.onDone?.(false);
      return null;
    }
    // 始めと終わりは、構える・戻る
    const k = Math.min(1, s.t / 0.25, (s.time - s.t) / 0.3);
    const u = (Math.max(0, s.t - SCROLL_TURN_TIME) % SCROLL_STROKE) / SCROLL_STROKE;
    const move = u < 0.6 ? smooth(u / 0.6) : 1 - smooth((u - 0.6) / 0.4);
    // 手の高さ（0 = ひざの前、1 = 頭の上）。下へは高いところから、上へは低いところから動かす
    return { k, high: s.down ? 1 - move : move };
  }

  private clampX(x: number): number {
    const w = this.stage.width;
    return clamp(x, Math.min(EDGE, w / 2), Math.max(w - EDGE, w / 2));
  }
}

/**
 * 低いところを押す動きの進み。steps を順に進める（時間が null の段は、release が来るまで）。
 * kind は、いま見せている動き（腹ばいで届かなければ、途中で edge から drop に替わる）
 */
interface LowPress {
  kind: Low["kind"];
  side: 1 | -1;
  steps: [LowStep, number | null][];
  /** いまの段と、その段に入ってからの時間（秒） */
  at: number;
  t: number;
  /** 腹ばいで、届くまでにのりだす度合い（0〜1） */
  lean: number;
  /** とびおりるとき：跳ぶ前の足もと（CSS ピクセル）と着地する場所、落ちる高さ（メートル）、宙にいる時間（秒）、床からの高さの移り変わり */
  /** とびおりるときに決める。toX は押すときにいる場所、pass は押すまでの時間（秒） */
  fall?: { fromX: number; toX: number; pass: number; height: number; air: number; lift: (t: number) => number };
}
type LowStep =
  | "down"
  | "poke"
  | "hold"
  | "back"
  | "up"
  | "kneel"
  | "flop"
  | "reach"
  | "wave"
  | "lean"
  | "strain"
  | "unreach"
  | "getup"
  | "ready"
  | "air"
  | "land";

/**
 * height（メートル）の高さからとびおりるときの、床からの高さの移り変わり（lift。t は跳んでからの秒）と、着地するまでの時間（air）。
 * 小さく跳び上がってから、重力で落ちる。落ちる速さは、空気を受けて DROP_SPEED に近づく
 */
function fallCurve(height: number): { air: number; lift: (t: number) => number } {
  const step = 1 / 240;
  const drag = GRAVITY / (DROP_SPEED * DROP_SPEED);
  const samples = [height];
  let h = height;
  let v = Math.sqrt(2 * GRAVITY * DROP_HOP); // 上向きがプラス
  while (h > 0 && samples.length < 240 * 20) {
    v += (-GRAVITY + (v < 0 ? drag * v * v : 0)) * step;
    h += v * step;
    samples.push(Math.max(0, h));
  }
  const air = (samples.length - 1) * step;
  return {
    air,
    lift: (t) => {
      const i = clamp(t / step, 0, samples.length - 1);
      const n = Math.floor(i);
      const a = samples[n]!;
      return a + ((samples[Math.min(n + 1, samples.length - 1)]! - a) * (i - n));
    },
  };
}

/** 0〜1 を、動き始めと止まる前がゆっくりになるように曲げる */
function smooth(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** クリックに向かって最初は二次曲線で加速し、後半は対称に減速する。 */
function easeClick(t: number): number {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) ** 2;
}

/** 体のメッシュがみな影を落とすようにする（影をつけていないあいだは、何もしない） */
function castShadow(object: THREE.Object3D) {
  object.traverse((o) => {
    o.castShadow = true;
  });
}
