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
  /** (x, y) の真下まで床の上を歩いて移動する。y はまだ使っていない（画面の中の移動は #22） */
  | { type: "walkTo"; id?: number; x: number; y: number }
  /** その場でジャンプする。着地して立ったら done を返す */
  | { type: "jump"; id?: number }
  /** seconds 秒（省くと 1.5 秒）しゃがんで、立ち上がる。立ったら done を返す */
  | { type: "crouch"; id?: number; seconds?: number }
  /**
   * (x, y) に手を伸ばして押す。手が届かない高さならジャンプする。
   * 手が届いたら { type: "touched", id } を返し、release が来るまで押したまま待つ（5 秒たったら自分で戻る）。
   * 戻って着地したら done を返す。クリックそのものはバックエンドが送る（体は押しているように見せるだけ）
   */
  | { type: "pressAt"; id?: number; x: number; y: number }
  /** pressAt で押したまま待っている体を、着地させる（バックエンドがクリックを送り終えたとき） */
  | { type: "release"; id: number }
  /** 吹き出しにセリフを出し、そのあいだ表情を変える */
  | { type: "say"; id?: number; text: string; emotion?: Emotion };

/** 体 → バックエンド：体で起きたこと */
export type BodyEvent =
  /** 体の準備ができて、指示を受け取れるようになった */
  | { type: "ready" }
  /** 使う人が NEMU. をクリックした */
  | { type: "clicked" }
  /** id の付いた指示が終わった。interrupted が true なら、次の指示が来て途中で止められた（着いていない） */
  | { type: "done"; id: number; interrupted: boolean }
  /** pressAt で、手が押す場所に届いた。バックエンドはここでクリックを送る */
  | { type: "touched"; id: number };
