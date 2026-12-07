import type { CharacterDef } from "../character";
import { createPlaceholderBody } from "./placeholder";
import { createSlimeBody } from "./slime";
import { loadVrmBody } from "./vrm";

/** 専用のセリフがないキャラや、ドラッグ＆ドロップで読み込んだ VRM 用 */
export const GENERIC_SAMPLE_LINES = ["こんにちは。", "聞こえますか？", "準備できました。"] as const;
export const GENERIC_FAREWELL_LINES = ["またね〜", "おつかれさま！", "また会おうね。"] as const;

// キャラの一覧。ここに足すと、切り替えのメニュー（ブラウザのボタン）に出る。
// タスクトレイのメニューは Rust 側（src-tauri/src/tray.rs の CHARACTERS）にも同じ id と名前を足す。
// 足し方は app/README.md の「キャラを足す」。

export const CHARACTERS: CharacterDef[] = [
  {
    id: "nemu",
    name: "NEMU.",
    sampleLines: [
      "おはよ……って、もう夜！？",
      "んー……ちょっと考えてる。",
      "あっ、ここだ！",
      "できた！ ……もう寝ていい？",
      "探してたページ、見つけたよ。あとで見返せるように、そのまま開いておくね。",
      "どうしたの？",
    ],
    farewellLines: ["またね〜", "おつかれさま！", "じゃあ、またあとでね。", "おやすみ〜", "消さないで〜"],
    // public/models/nemu.vrm を読む。読めなければ（Git LFS から取っていないなど）仮の体
    create: () => loadVrmBody("/models/nemu.vrm").catch(() => createPlaceholderBody()),
  },
  {
    id: "dummy",
    name: "仮の体",
    sampleLines: ["テスト中です。", "ここにいます。", "準備できました。"],
    farewellLines: ["テスト終了です。", "またお会いしましょう。", "おつかれさまでした。"],
    create: async () => createPlaceholderBody(),
  },
  {
    id: "slime",
    name: "スライム",
    sampleLines: ["ぷるぷる。", "ぷにっ！", "ぷる？ なあに？"],
    farewellLines: ["ぷるっ、またね〜", "ぷに……おやすみ。", "またぷるぷるしようね。"],
    create: async () => createSlimeBody(),
  },
];

/** 最初に出すキャラ */
export const DEFAULT_CHARACTER = "nemu";

export function findCharacter(id: string): CharacterDef | undefined {
  return CHARACTERS.find((c) => c.id === id);
}
