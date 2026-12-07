import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

type Motion = { id: string; label: string; symbol: string };

const motions: Motion[] = [
  { id: "motion-walk", label: "歩く", symbol: "→" },
  { id: "motion-jump", label: "ジャンプ", symbol: "↑" },
  { id: "motion-move", label: "画面内を移動", symbol: "↗" },
  { id: "motion-crouch", label: "しゃがむ", symbol: "↓" },
  { id: "motion-tap", label: "ポチ（クリック）", symbol: "◎" },
  { id: "motion-scroll", label: "スクロール", symbol: "↕" },
  { id: "motion-type", label: "タイピング", symbol: "⌨" },
];

const pointerActions: Motion[] = [
  { id: "follow-chase", label: "追いかける", symbol: "⇢" },
  { id: "follow-become", label: "カーソルになる", symbol: "↖" },
  { id: "follow-off", label: "やめる", symbol: "■" },
];

const status = document.querySelector<HTMLElement>("#motion-status")!;
const desktop = isTauri();

function showActions(container: HTMLElement, actions: Motion[]) {
  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action";
    const symbol = document.createElement("span");
    symbol.className = "action-symbol";
    symbol.setAttribute("aria-hidden", "true");
    symbol.textContent = action.symbol;
    const label = document.createElement("span");
    label.textContent = action.label;
    button.append(symbol, label);
    button.disabled = !desktop;
    button.addEventListener("click", async () => {
      try {
        await invoke("play_motion", { motion: action.id });
        status.textContent = `「${action.label}」を送信しました`;
      } catch (error) {
        console.error(error);
        status.textContent = "動きを再生できませんでした";
      }
    });
    container.append(button);
  }
}

showActions(document.querySelector<HTMLElement>("#motions")!, motions);
showActions(document.querySelector<HTMLElement>("#pointer-actions")!, pointerActions);
if (desktop) {
  const grip = document.querySelector<HTMLElement>("#resize-grip")!;
  grip.hidden = false;
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void getCurrentWindow().startResizeDragging("SouthEast").catch(console.error);
  });
} else {
  status.textContent = "動きを試すには NEMU. のデスクトップ版を開いてください。";
}
