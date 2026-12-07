import type { BodyCommand } from "./messages";
import type { Stage } from "./stage";

/**
 * 動きを1つずつ出すデモの入口（ブラウザで開いたとき：npm run dev）。
 * ボタンかキー（W：歩く、J：ジャンプ、C：しゃがむ、P：ポチ、S：スクロール、T：タイピング、F：マウスを追いかける、M：カーソルになる）で、バックエンドと同じ指示を体に送る。
 * Tauri のアプリでは、ウィンドウがキーもクリックも受け取らないので、タスクトレイのメニュー「動きを見る」から出す（src-tauri/src/tray.rs）
 */
export function setupMotionDemo(
  el: HTMLElement,
  send: (command: BodyCommand) => void,
  nemuX: () => number,
  stage: Stage,
) {
  let scrollDown = false;
  /** マウスとのかかわり方。同じボタンをもう一度押すとやめる */
  let follow: "chase" | "become" | "off" = "off";
  const words = ["明日の天気", "NEMU.", "おいしいプリン 近く"];
  let word = 0;
  const motions: { key: string; label: string; command: () => BodyCommand }[] = [
    {
      key: "w",
      label: "歩く",
      // 画面の右半分にいれば左へ、左半分にいれば右へ
      command: () => {
        const x = nemuX() > stage.width / 2 ? stage.width * 0.3 : stage.width - 200;
        return { type: "walkTo", x, y: 0 };
      },
    },
    { key: "j", label: "ジャンプ", command: () => ({ type: "jump" }) },
    { key: "c", label: "しゃがむ", command: () => ({ type: "crouch" }) },
    { key: "p", label: "ポチ", command: () => ({ type: "tap" }) },
    {
      key: "s",
      label: "スクロール",
      // 押すたびに下・上を交互に
      command: () => ({ type: "scroll", direction: (scrollDown = !scrollDown) ? "down" : "up" }),
    },
    {
      key: "f",
      label: "追いかける",
      command: () => ({ type: "followCursor", mode: (follow = follow === "chase" ? "off" : "chase") }),
    },
    {
      key: "m",
      label: "カーソルになる",
      command: () => ({ type: "followCursor", mode: (follow = follow === "become" ? "off" : "become") }),
    },
    { key: "t", label: "タイピング", command: () => ({ type: "typeText", text: words[word++ % words.length] }) },
  ];

  for (const m of motions) {
    const button = document.createElement("button");
    button.textContent = `${m.label}（${m.key.toUpperCase()}）`;
    button.addEventListener("click", () => send(m.command()));
    el.append(button);
  }
  window.addEventListener("keydown", (e) => {
    const m = motions.find((m) => m.key === e.key.toLowerCase());
    if (m && !e.repeat) send(m.command());
  });
}
