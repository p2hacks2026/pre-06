// 短い場面（性格の出る反応）。セリフ・表情・目線を、決めた時刻に順に出す。指示やドラッグが来たら、その場でやめる。
// - grumpyWake（要望45）：居眠りを起こされる → 少しとげのある返事 → 相手の反応を見て言い過ぎたと気づく → 目を戻して短く謝る。
//   謝った直後に笑顔へ飛ばず、少し気まずさを残す。同じ展開を続けない（10 分以内なら、やわらかい返事だけ）
// - awkward（要望47）：すぐに目を合わせられず、返事が少し遅れて「あー」……「うん」。言い終わりに一度だけ目を戻す
// - busyGlance（要望43）：作業中の軽いクリックに、目だけで気づいたと返して、仕事へ目を戻す。無視ではないと分かるように
// - talkWait（要望44・提案4）：相手のほうを向いたまま、空いた手で「ちょっと待って」。会話が一区切りしてから、こちらに返事をする。
//   ネルカがまだいないので、デバッグで試験の相手を立てるときだけ（いない人物と話しているように見せない）
// - yieldTalk（依頼文 B15）：話し出しかけて、相手に譲る
// - quarrel（要望42）：架空の投稿を読む → 目が止まる → 返事を打ちかける → 指が止まる → 読み返して言い直す。実際の X には送らない
// どの場面を、いつ出すかは pickWakeScene（純粋。app/tests/scenes.test.mjs）。

import type { Emotion } from "./messages";

export type SceneName = "grumpyWake" | "softWake" | "awkward" | "busyGlance" | "talkWait" | "quarrel" | "yieldTalk";

/** 場面のために体に頼むこと */
export interface SceneStage {
  say(text: string, emotion: Emotion): void;
  emotion(emotion: Emotion): void;
  /** 話すのを途中でやめる（吹き出しを消す） */
  hush?(): void;
  /** side：-1 で体の右下、1 で左下を見る。0 で見るのをやめる（ふだんの目線に戻す） */
  lookAside(side: -1 | 0 | 1): void;
  /** 待機の動きを 1 つ見せる */
  act(name: "phone" | "palmWait" | "sigh"): void;
  /** 打ちかけの文字を見せる（null で消す）。どこにも送らない */
  draft(text: string | null): void;
}

type Step = { at: number; run: (s: SceneStage) => void };

const SCENES: Record<SceneName, Step[]> = {
  grumpyWake: [
    { at: 0, run: (s) => { s.say("……なに。いま、寝てたんだけど。", "angry"); } },
    // 相手の反応を見る間（目はこちら、表情はゆるむ）
    { at: 2.6, run: (s) => { s.lookAside(0); s.emotion("neutral"); } },
    // 言い過ぎたと気づいて、目をそらす
    { at: 3.4, run: (s) => { s.lookAside(1); s.emotion("sad"); } },
    { at: 4.2, run: (s) => s.say("……あ、ごめん。いまの、言い方きつかった。", "sad") },
    // 目を戻して、気まずさを少し残したまま、ふだんの顔へ
    { at: 7.0, run: (s) => { s.lookAside(0); s.emotion("neutral"); } },
  ],
  softWake: [
    { at: 0, run: (s) => { s.say("ん……起きてるよ。", "relaxed"); } },
    { at: 2.4, run: (s) => s.emotion("neutral") },
  ],
  busyGlance: [
    { at: 0.15, run: (s) => s.lookAside(0) },
    { at: 0.95, run: (s) => s.lookAside(-1) },
    { at: 2.4, run: (s) => s.lookAside(0) },
  ],
  talkWait: [
    { at: 0, run: (s) => { s.draft("（試験の相手）……で、その話なんだけど"); s.lookAside(1); s.emotion("neutral"); } },
    // ここで使う人が呼んだことにする：顔は相手のまま、手だけこちらへ
    { at: 2, run: (s) => s.act("palmWait") },
    { at: 4.8, run: (s) => s.lookAside(1) },
    { at: 6, run: (s) => s.draft(null) },
    // 一区切りしてから、こちらへ
    { at: 6.8, run: (s) => { s.lookAside(0); s.say("ごめん、待たせた。なに？", "neutral"); } },
  ],
  quarrel: [
    { at: 0, run: (s) => { s.act("phone"); s.emotion("neutral"); } },
    { at: 2.6, run: (s) => s.emotion("angry") },
    { at: 3.4, run: (s) => s.draft("（架空の投稿への返事）は？ それ、読んでから言ってる") },
    // 指が止まって、読み返す
    { at: 6.2, run: (s) => { s.emotion("neutral"); s.draft("（架空の投稿への返事）は？ それ、"); } },
    { at: 7.4, run: (s) => s.draft("（架空の投稿への返事）") },
    { at: 8.6, run: (s) => s.draft("（架空の投稿への返事）うちは、こう読んだ。") },
    { at: 10.4, run: (s) => { s.draft(null); s.say("……まあ、いいか。送らないでおく。", "neutral"); } },
    { at: 12.6, run: (s) => s.act("sigh") },
  ],
  // 話し出しかけて、相手に譲る（依頼文 B15。試験の相手）：顔を上げて話しかける → 相手が話し始める → 一拍残してやめ、聞く → 終わってから返す
  yieldTalk: [
    { at: 0, run: (s) => { s.lookAside(0); s.say("ねえ、さっきの……", "neutral"); } },
    { at: 1.1, run: (s) => { s.lookAside(1); s.draft("（試験の相手）ごめん、先にいい？"); } },
    { at: 1.5, run: (s) => { s.hush?.(); s.emotion("relaxed"); } },
    { at: 4.2, run: (s) => s.draft(null) },
    { at: 4.8, run: (s) => { s.lookAside(0); s.say("うん。それで？", "relaxed"); } },
    { at: 6.6, run: (s) => s.emotion("neutral") },
  ],
  awkward: [
    { at: 0, run: (s) => { s.lookAside(-1); s.emotion("neutral"); } },
    { at: 0.7, run: (s) => { s.say("あー……", "neutral"); } },
    { at: 1.9, run: (s) => s.say("……うん。", "neutral") },
    // 言い終わりに一度だけ目を戻す
    { at: 2.5, run: (s) => s.lookAside(0) },
  ],
};

/** 作業中にクリックされたとき：1 回目は目だけで返し、続けて呼ばれたら（window 秒以内）ちゃんと応じる */
export function answersNow(working: boolean, sinceGlance: number, window = 6): boolean {
  return !working || sinceGlance < window;
}

/** 起こされたときの場面。前のとげのある返事から minGap 秒たっていなければ、やわらかい返事にする（ユーザーを繰り返し責めない） */
export function pickWakeScene(now: number, lastGrumpy: number, minGap = 600): SceneName {
  return now - lastGrumpy >= minGap ? "grumpyWake" : "softWake";
}

/** 場面の長さ（最後の段の時刻＋余韻） */
export function sceneLength(name: SceneName): number {
  return SCENES[name].at(-1)!.at + 1;
}

/** 場面を流す。play で始め、cancel でやめる（目線を戻す）。時刻は秒 */
export class ScenePlayer {
  current: SceneName | null = null;
  private timers: number[] = [];
  private lastGrumpy = -Infinity;

  constructor(
    private readonly stage: SceneStage,
    private readonly setTimer: (fn: () => void, ms: number) => number = (fn, ms) => window.setTimeout(fn, ms),
    private readonly clearTimer: (id: number) => void = (id) => window.clearTimeout(id),
    private readonly clock: () => number = () => performance.now() / 1000,
  ) {}

  play(name: SceneName) {
    this.cancel();
    if (name === "grumpyWake") this.lastGrumpy = this.clock();
    this.current = name;
    for (const step of SCENES[name]) {
      this.timers.push(this.setTimer(() => step.run(this.stage), step.at * 1000));
    }
    this.timers.push(this.setTimer(() => (this.current = null), sceneLength(name) * 1000));
  }

  /** 起こされた：とげのある返事か、やわらかい返事かを選んで流す */
  wake() {
    this.play(pickWakeScene(this.clock(), this.lastGrumpy));
  }

  cancel() {
    if (!this.current && this.timers.length === 0) return;
    for (const t of this.timers) this.clearTimer(t);
    this.timers = [];
    if (this.current) {
      this.stage.draft(null);
      this.stage.lookAside(0);
    }
    this.current = null;
  }
}
