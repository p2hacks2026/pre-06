import type { BodyCommand } from "./messages";
import type { Stage } from "./stage";

/**
 * 動きを1つずつ出すデモの入口（ブラウザで開いたとき：npm run dev）。
 * ボタンかキー（W：歩く、J：ジャンプ、C：しゃがむ、P：ポチ、S：スクロール、T：タイピング、F：マウスを追いかける、M：カーソルになる、G：画面の中を移動する）で、バックエンドと同じ指示を体に送る。
 * Tauri のアプリでは、ウィンドウがキーもクリックも受け取らないので、タスクトレイのメニュー「動きを見る」から出す（src-tauri/src/tray.rs）
 */
export function setupMotionDemo(
  el: HTMLElement,
  pocketDemo: HTMLElement,
  send: (command: BodyCommand) => void,
  nemuX: () => number,
  stage: Stage,
) {
  let scrollDown = false;
  /** 「移動する」で回る場所（画面の幅・高さに対する割合。1 より下は床） */
  const spots = [
    [0.3, 0.45],
    [0.55, 0.25],
    [0.75, 0.6],
    [0.6, 2],
  ];
  let spot = 0;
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
    {
      key: "g",
      label: "移動する",
      // 画面の中の3か所と床を順に回る
      command: () => {
        const [fx, fy] = spots[spot++ % spots.length];
        return { type: "moveTo", x: stage.width * fx, y: stage.height * fy };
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

  // ブラウザ版で、閉じる操作とモーションを一緒に試すための仮ウィンドウ。
  const preview = document.createElement("div");
  preview.className = "pocket-preview";
  preview.innerHTML = `
    <div class="pocket-preview__bar">
      <span class="pocket-preview__tab">調べもの</span>
      <button type="button" class="pocket-preview__close" aria-label="タブを閉じる">×</button>
    </div>
    <div class="pocket-preview__body">
      <strong>今日の予定</strong>
      <span>このタブを閉じると、NEMU. がたたんでポケットにしまいます。</span>
    </div>
  `;
  const close = preview.querySelector<HTMLButtonElement>(".pocket-preview__close")!;
  const reopen = document.createElement("button");
  reopen.className = "pocket-preview__reopen";
  reopen.textContent = "タブをもう一度開く";
  reopen.hidden = true;
  pocketDemo.append(preview, reopen);

  const closeTab = () => {
    if (preview.classList.contains("folding")) return;
    const rect = preview.getBoundingClientRect();
    const pocketX = nemuX() - (rect.left + rect.width / 2);
    const pocketY = stage.floorY - 78 - (rect.top + rect.height / 2);
    preview.style.setProperty("--pocket-x", `${pocketX}px`);
    preview.style.setProperty("--pocket-y", `${pocketY}px`);
    preview.style.setProperty("--middle-x", `${pocketX * 0.52}px`);
    preview.style.setProperty("--middle-y", `${pocketY * 0.52}px`);
    preview.classList.add("folding");
    close.disabled = true;
    reopen.hidden = true;
    send({ type: "pocket" });
    preview.addEventListener(
      "animationend",
      () => {
        preview.hidden = true;
        reopen.hidden = false;
      },
      { once: true },
    );
  };
  close.addEventListener("click", closeTab);
  reopen.addEventListener("click", () => {
    preview.hidden = false;
    preview.classList.remove("folding");
    preview.style.removeProperty("--pocket-x");
    preview.style.removeProperty("--pocket-y");
    preview.style.removeProperty("--middle-x");
    preview.style.removeProperty("--middle-y");
    close.disabled = false;
    reopen.hidden = true;
  });
}
