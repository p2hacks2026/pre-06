import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { chosenBrainId, clearChat, setupChat } from "./chat";
import { setupMemoryView } from "./memory-view";
import { setupGlass } from "./glass";
import { setupRoutines } from "./routine";

// ---- チャットの画面と設定の画面の切り替え。右上の設定マークで設定へ、左上の「‹」でチャットに戻る ----
const chatView = document.querySelector<HTMLElement>("#chat")!;
const settingsView = document.querySelector<HTMLElement>("#settings")!;
function showView(view: "chat" | "settings") {
  chatView.hidden = view !== "chat";
  settingsView.hidden = view !== "settings";
  if (view === "chat") document.querySelector<HTMLTextAreaElement>("#input")!.focus();
}
document.querySelector("#open-settings")!.addEventListener("click", () => showView("settings"));
document.querySelector("#back-to-chat")!.addEventListener("click", () => showView("chat"));
document.querySelector("#clear-chat")!.addEventListener("click", async () => {
  try {
    await clearChat();
    status.textContent = "チャットの記録と NEMU. の記憶を消しました";
  } catch (error) {
    status.textContent = String(error);
  }
});

type Motion = { id: string; label: string; symbol: string };

const motions: Motion[] = [
  { id: "motion-walk", label: "歩く", symbol: "→" },
  { id: "motion-jump", label: "ジャンプ", symbol: "↑" },
  { id: "motion-move", label: "画面内を移動", symbol: "↗" },
  { id: "motion-crouch", label: "しゃがむ", symbol: "↓" },
  { id: "motion-hop", label: "はねる", symbol: "⌒" },
  { id: "motion-tap", label: "クリック", symbol: "◎" },
  { id: "motion-press", label: "立って押す", symbol: "↥" },
  { id: "motion-stretch", label: "背伸びジャンプで押す", symbol: "⤒" },
  { id: "motion-leap", label: "大ジャンプで押す", symbol: "⇑" },
  { id: "motion-squat-press", label: "しゃがんで押す", symbol: "⤓" },
  { id: "motion-prone-press", label: "腹ばいで押す", symbol: "⇲" },
  { id: "motion-drop-press", label: "飛び降りて押す", symbol: "⇓" },
  { id: "motion-scroll", label: "スクロール", symbol: "↕" },
  { id: "motion-type", label: "タイピング", symbol: "⌨" },
  { id: "motion-panel", label: "透明なパネルを押す", symbol: "▭" },
  { id: "motion-grab", label: "つかまれる", symbol: "⇧" },
  { id: "motion-spin", label: "回される", symbol: "⟳" },
  { id: "motion-enter", label: "登場", symbol: "⇡" },
  { id: "motion-exit", label: "退場", symbol: "⇣" },
];

/** 状態ごとの動き。id はタスクトレイの「動きを見る」と同じ（tray.rs の play_motion） */
const stateActions: Motion[] = [
  { id: "state-thinking", label: "考え中", symbol: "…" },
  { id: "state-working", label: "作業中", symbol: "⚙" },
  { id: "state-waiting", label: "確認待ち", symbol: "?" },
  { id: "state-done", label: "できた", symbol: "✓" },
  { id: "state-trouble", label: "困った", symbol: "!" },
  { id: "state-idle", label: "なし", symbol: "■" },
];

/** 待機の動き。id はタスクトレイの「待機を見る」と同じ（tray.rs の IDLE_ACTS） */
const idleActions: Motion[] = [
  { id: "idle-look", label: "きょろきょろ", symbol: "◐" },
  { id: "idle-shift", label: "体重移動", symbol: "⇄" },
  { id: "idle-yawn", label: "あくび", symbol: "○" },
  { id: "idle-stretch", label: "のび", symbol: "⇕" },
  { id: "idle-neck", label: "首回し", symbol: "↻" },
  { id: "idle-toeTap", label: "つま先トントン", symbol: "♪" },
  { id: "idle-scratch", label: "頭かき", symbol: "≈" },
  { id: "idle-phone", label: "スマホ", symbol: "▯" },
  { id: "idle-doze", label: "居眠り", symbol: "z" },
  { id: "idle-startle", label: "はっと気づく", symbol: "‼" },
  { id: "idle-skip", label: "待ち時間を飛ばす", symbol: "»" },
];

const pointerActions: Motion[] = [
  { id: "follow-chase", label: "追いかける", symbol: "⇢" },
  { id: "follow-become", label: "カーソルになる", symbol: "↖" },
  { id: "follow-off", label: "やめる", symbol: "■" },
];

const status = document.querySelector<HTMLElement>("#motion-status")!;
const desktop = isTauri();
setupGlass(desktop && /Windows/.test(navigator.userAgent));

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

// ---- 影をつける・消す。いまの状態は、NEMU. のウィンドウが localStorage に残したもの（main.ts の SHADOW_KEY） ----
const SHADOW_KEY = "nemu.shadow";
const shadowSwitch = document.querySelector<HTMLInputElement>("#shadow")!;
function showShadow() {
  shadowSwitch.checked = localStorage.getItem(SHADOW_KEY) !== "off";
}
showShadow();
// タスクトレイのメニューで切り替えたときも合わせる
window.addEventListener("storage", (event) => {
  if (event.key === SHADOW_KEY) showShadow();
});
window.addEventListener("focus", showShadow);
shadowSwitch.disabled = !desktop;
shadowSwitch.addEventListener("change", async () => {
  const on = shadowSwitch.checked;
  try {
    await invoke("set_shadow", { on });
    status.textContent = on ? "影をつけました" : "影を消しました";
  } catch (error) {
    console.error(error);
    shadowSwitch.checked = !on;
    status.textContent = "影を切り替えられませんでした";
  }
});

// ---- 動きの名前の札（#241）。NEMU. のウィンドウと同じ localStorage を書きかえると、NEMU. が storage のイベントで合わせる ----
const MOTION_LABEL_KEY = "nemu.motionLabel";
const motionLabelSwitch = document.querySelector<HTMLInputElement>("#motion-label")!;
const showMotionLabel = () => (motionLabelSwitch.checked = localStorage.getItem(MOTION_LABEL_KEY) === "on");
showMotionLabel();
window.addEventListener("storage", (event) => {
  if (event.key === MOTION_LABEL_KEY) showMotionLabel();
});
window.addEventListener("focus", showMotionLabel);
motionLabelSwitch.addEventListener("change", () => {
  const on = motionLabelSwitch.checked;
  localStorage.setItem(MOTION_LABEL_KEY, on ? "on" : "off");
  status.textContent = on ? "動きの名前を出しました" : "動きの名前を消しました";
});

// ---- AI に任せる（#164）：フルアクセスモード。オンなら、取り消せない操作の前にも聞かない ----
const fullAccess = document.querySelector<HTMLInputElement>("#full-access")!;
fullAccess.disabled = !desktop;
if (desktop) {
  void invoke<{ fullAccess: boolean }>("ai_settings")
    .then((s) => (fullAccess.checked = s.fullAccess))
    .catch(console.error);
}
fullAccess.addEventListener("change", async () => {
  const on = fullAccess.checked;
  try {
    await invoke("set_full_access", { on });
    status.textContent = on ? "全部任せる（確認しない）にしました" : "取り消せない操作の前に確認するようにしました";
  } catch (error) {
    fullAccess.checked = !on;
    status.textContent = String(error);
  }
});

// ---- 裏操作モード（#187）。タスクトレイのメニューで変えたときも合わせる ----
const backgroundMode = document.querySelector<HTMLInputElement>("#background-mode")!;
backgroundMode.disabled = !desktop;
const loadBackground = () =>
  invoke<{ background: boolean }>("ai_settings")
    .then((s) => (backgroundMode.checked = s.background))
    .catch(console.error);
if (desktop) {
  void loadBackground();
  void listen("ai-settings", () => void loadBackground());
} else {
  backgroundMode.checked = true;
}
backgroundMode.addEventListener("change", async () => {
  const on = backgroundMode.checked;
  try {
    await invoke("set_background", { on });
    status.textContent = on ? "裏で操作するようにしました" : "NEMU. が全身で動いて操作するようにしました";
  } catch (error) {
    backgroundMode.checked = !on;
    status.textContent = String(error);
  }
});

// ---- 触らせないアプリ（#187）。1行に1つ、実行ファイルの名前。打ち終わって少ししたら残す ----
// ---- NEMU. 専用フォルダ（ドキュメント\NEMU）をエクスプローラーで開く ----
const openNemuFolder = document.querySelector<HTMLButtonElement>("#open-nemu-folder")!;
openNemuFolder.disabled = !desktop;
openNemuFolder.addEventListener("click", async () => {
  try {
    const path = await invoke<string>("open_nemu_folder");
    status.textContent = `${path} を開きました`;
  } catch (error) {
    status.textContent = String(error);
  }
});

const blockedApps = document.querySelector<HTMLTextAreaElement>("#blocked-apps")!;
blockedApps.disabled = !desktop;
if (desktop) {
  void invoke<{ blockedApps: string[] }>("ai_settings")
    .then((s) => (blockedApps.value = s.blockedApps.join("\n")))
    .catch(console.error);
}
let blockedTimer = 0;
blockedApps.addEventListener("input", () => {
  window.clearTimeout(blockedTimer);
  blockedTimer = window.setTimeout(async () => {
    const apps = blockedApps.value.split("\n").map((a) => a.trim()).filter(Boolean);
    try {
      await invoke("set_blocked_apps", { apps });
      status.textContent = apps.length ? `触らせないアプリ：${apps.join("、")}` : "どのアプリも触れるようにしました";
    } catch (error) {
      status.textContent = String(error);
    }
  }, 600);
});

// ---- アプリのアイコン（#135）。選べるものと絵は app_icon.rs の CHOICES と public/app-icons/ にそろえる ----
const appIcons = [
  { id: "a", label: "寝顔" },
  { id: "b", label: "N." },
  { id: "c", label: "フードの顔" },
  { id: "d", label: "ターミナル" },
];
async function showAppIcons() {
  const container = document.querySelector<HTMLElement>("#app-icons")!;
  const current = desktop ? await invoke<string>("app_icon").catch(() => "c") : "c";
  for (const icon of appIcons) {
    const label = document.createElement("label");
    label.className = "app-icon";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "app-icon";
    radio.value = icon.id;
    radio.checked = icon.id === current;
    radio.disabled = !desktop;
    radio.addEventListener("change", async () => {
      try {
        await invoke("set_app_icon", { id: icon.id });
        status.textContent = `アイコンを「${icon.label}」にしました`;
      } catch (error) {
        console.error(error);
        status.textContent = "アイコンを変えられませんでした";
      }
    });
    const image = document.createElement("img");
    image.src = `/app-icons/${icon.id}.png`;
    image.alt = "";
    const name = document.createElement("span");
    name.textContent = icon.label;
    label.append(radio, image, name);
    container.append(label);
  }
}

void showAppIcons();
void setupChat();
void setupRoutines(status, chosenBrainId);
void setupMemoryView(status);
showActions(document.querySelector<HTMLElement>("#motions")!, motions);
showActions(document.querySelector<HTMLElement>("#pointer-actions")!, pointerActions);
showActions(document.querySelector<HTMLElement>("#state-actions")!, stateActions);
showActions(document.querySelector<HTMLElement>("#idle-actions")!, idleActions);
if (desktop) {
  const grip = document.querySelector<HTMLElement>("#resize-grip")!;
  const settingsWindow = getCurrentWindow();
  let drag: { id: number; x: number; y: number; width: number; height: number } | undefined;
  let frame = 0;
  grip.hidden = false;
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId,
      x: event.screenX,
      y: event.screenY,
      width: window.innerWidth,
      height: window.innerHeight,
    };
  });
  function resizeFromPointer(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    const width = Math.max(340, drag.width + event.screenX - drag.x);
    const height = Math.max(300, drag.height + event.screenY - drag.y);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      void settingsWindow.setSize(new LogicalSize(width, height)).catch(console.error);
    });
  }
  grip.addEventListener("pointermove", resizeFromPointer);
  grip.addEventListener("pointerup", resizeFromPointer);
  grip.addEventListener("lostpointercapture", () => {
    drag = undefined;
  });
} else {
  status.textContent = "動きを試すには NEMU. のデスクトップ版を開いてください。";
}
