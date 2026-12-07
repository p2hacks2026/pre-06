// ブラウザだけで開いたとき（npm run dev）の、チャットのダミーの返事。
// 画面の見た目と流れを、AI の CLI なしで確かめるためのもの。本物は src-tauri/src/chat.rs。
import type { BrainInfo } from "./chat";

const replies = [
  "そうなんだ！もっと聞かせて〜",
  "なるほどね。NEMU. もそう思うよ",
  "えへへ、話しかけてくれてうれしいな",
  "ふむふむ…それって、けっこう大事なことかも！",
];

export function mockBrains(): BrainInfo[] {
  return [
    { id: "claude", label: "Claude Code", installed: true },
    { id: "codex", label: "Codex", installed: false },
    { id: "gemini", label: "Gemini CLI", installed: false },
  ];
}

export async function mockReply(text: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 1200));
  if (text.includes("エラー")) throw new Error("（ブラウザのダミー）うまく答えられなかった");
  return replies[Math.floor(Math.random() * replies.length)];
}
