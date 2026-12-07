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
  ];
}

let stopped = false;

export function mockStop() {
  stopped = true;
}

/** 本物と同じく、返事を少しずつ onDelta に流す。「エラー」をふくめると失敗する */
export async function mockReply(text: string, onDelta: (delta: string) => void) {
  stopped = false;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await wait(800);
  if (text.includes("エラー")) throw new Error("（ブラウザのダミー）うまく答えられなかった");
  const answer = replies[Math.floor(Math.random() * replies.length)];
  let sent = "";
  for (const char of answer) {
    if (stopped) return { text: sent, stopped: true };
    sent += char;
    onDelta(char);
    await wait(80);
  }
  return { text: answer, stopped: false };
}
