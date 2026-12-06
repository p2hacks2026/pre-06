// 体（フロントエンド）とバックエンド（Rust）のあいだのメッセージ。
// 形を変えるときは、src-tauri/src/messages.rs と backend-mock.ts も一緒に変える。
// 決めた理由は docs/decisions/005-body-messages.md。

/** 気持ち。VRM の表情の名前と同じ */
export type Emotion = "neutral" | "happy" | "angry" | "sad" | "relaxed" | "surprised";

/**
 * バックエンド → 体：NEMU. にしてほしいこと。
 * x・y は、NEMU. のウィンドウの左上からの CSS ピクセル（y は下向き）。
 * id を付けると、終わったときに体が { type: "done", id, interrupted } を返す。
 */
export type BodyCommand =
  /** (x, y) の真下まで床の上を移動する。いまは横にすべるだけで、y は使っていない */
  | { type: "walkTo"; id?: number; x: number; y: number }
  /** 吹き出しにセリフを出し、そのあいだ表情を変える */
  | { type: "say"; id?: number; text: string; emotion?: Emotion };

/** 体 → バックエンド：体で起きたこと */
export type BodyEvent =
  /** 体の準備ができて、指示を受け取れるようになった */
  | { type: "ready" }
  /** 使う人が NEMU. をクリックした */
  | { type: "clicked" }
  /** id の付いた指示が終わった。interrupted が true なら、次の指示が来て途中で止められた（着いていない） */
  | { type: "done"; id: number; interrupted: boolean };
