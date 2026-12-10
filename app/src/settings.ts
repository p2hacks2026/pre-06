import "./fonts";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { setupCueSettings } from "./cue-settings";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { BUBBLE_STYLE_KEY, BUBBLE_TRANSPARENCY_KEY, readBubbleAppearance } from "./bubble-appearance";
import { chosenBrainId, clearChat, setupChat } from "./chat";
import { ANTIALIAS_KEY, readAntialias } from "./graphics";
import { setupMemoryView } from "./memory-view";
import { setupGlass } from "./glass";
import { setupHouse } from "./house";
import { EFFECT_KINDS, EFFECT_LABELS } from "./effects";
import MOTION_LIST from "./motions.json";
import { setupRoutines } from "./routine";
import UI_LIST from "./ui.json";

// ---- チャットの画面と設定の画面とデバッグ用の画面の切り替え。右上の設定マークで設定へ、左上の「‹」で1つ戻る ----
// チャットの画面は、家（箱庭）と並べて #home に入れてある（#383）
const homeView = document.querySelector<HTMLElement>("#home")!;
const settingsView = document.querySelector<HTMLElement>("#settings")!;
const debugView = document.querySelector<HTMLElement>("#debug")!;
void setupCueSettings(isTauri());
function showView(view: "chat" | "settings" | "debug") {
  homeView.hidden = view !== "chat";
  settingsView.hidden = view !== "settings";
  debugView.hidden = view !== "debug";
  if (view === "chat") document.querySelector<HTMLTextAreaElement>("#input")!.focus();
}
document.querySelector("#open-settings")!.addEventListener("click", () => showView("settings"));
document.querySelector("#back-to-chat")!.addEventListener("click", () => showView("chat"));
document.querySelector("#open-debug")!.addEventListener("click", () => showView("debug"));
document.querySelector("#back-from-debug")!.addEventListener("click", () => showView("settings"));
if (location.hash === "#debug") showView("debug");

// ---- 家（箱庭、#383）。幅が広いときは左にチャット・右に家、せまいときは左上の ⌂ と「チャット」で切り替える（settings.css の .home） ----
function showNarrow(which: "house" | "chat") {
  homeView.dataset.narrow = which;
  if (which === "chat") document.querySelector<HTMLTextAreaElement>("#input")!.focus();
}
document.querySelector("#show-house")!.addEventListener("click", () => showNarrow("house"));
document.querySelector("#show-chat")!.addEventListener("click", () => showNarrow("chat"));
// ネムを押すと、ネムに話しかける（チャットの入力欄へ）
const house = setupHouse(document.querySelector<HTMLElement>("#house")!, { onNemuClick: () => showNarrow("chat") });
house.catch(console.error);

// ---- リアクションのエフェクト（デバッグ用）：家のネムとデスクトップの NEMU. の両方に出す ----
for (const kind of EFFECT_KINDS) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "action";
  button.textContent = EFFECT_LABELS[kind];
  button.addEventListener("click", () => {
    void house.then((h) => h.play("nemu", kind));
    if (isTauri()) void invoke("show_effect", { kind }).catch(console.error);
  });
  document.querySelector("#effects")!.append(button);
}

// ---- 欄を、UI の一覧（ui.json）の種別で、使う人向けの設定とデバッグ用の画面に分ける ----
// 使う人向け（user）は設定の画面、デバッグ用（debug）はデバッグ用の画面。一覧にない欄は、使う人に見せないようにデバッグ用に置く。
// 欄を足すときは、<section> に data-ui="<id>" を付けて、ui.json の settings に種別と一緒に足す（docs/ui.md）。
// 足し忘れると、Rust のテスト（src-tauri/src/ui.rs）で CI が落ちる
const SETTINGS_KIND = new Map(UI_LIST.settings.map((e) => [e.id, e.kind]));
for (const section of document.querySelectorAll<HTMLElement>("section[data-ui]")) {
  const kind = SETTINGS_KIND.get(section.dataset.ui ?? "");
  if (!kind) console.error(`設定画面の欄 ${section.dataset.ui} が app/src/ui.json にない`);
  const view = kind === "user" ? settingsView : debugView;
  if (!view.contains(section)) view.insertBefore(section, view.querySelector(".settings-footer"));
}
document.querySelector("#clear-chat")!.addEventListener("click", async () => {
  try {
    await clearChat();
    status.textContent = "チャットの記録と NEMU. の記憶を消しました";
  } catch (error) {
    status.textContent = String(error);
  }
});

// 動きのボタンの一覧は motions.json に 1 か所だけ書く。タスクトレイの「動きを見る」（src-tauri/src/tray.rs）も同じファイルを読む。
// 足し方は docs/motions.md の「動きを足すとき」
type Motion = { id: string; group: string; label: string; symbol: string; ani?: string };
const MOTIONS: Motion[] = MOTION_LIST;
/** 設定の画面の欄（settings.html の id）と、そこに並べる動きの group */
const MOTION_PANELS = [
  ["#motions", "motion"],
  ["#pointer-actions", "pointer"],
  ["#state-actions", "state"],
  ["#idle-actions", "idle"],
] as const;

const status = document.querySelector<HTMLElement>("#motion-status")!;
/** デバッグ用の画面の知らせ */
const debugStatus = document.querySelector<HTMLElement>("#debug-status")!;
const desktop = isTauri();
setupGlass(desktop && /Windows/.test(navigator.userAgent));

// 吹き出しの見た目は、NEMU. のウィンドウが storage イベントを受け取って切り替える。
const bubbleStyle = document.querySelector<HTMLSelectElement>("#bubble-style")!;
const bubbleTransparency = document.querySelector<HTMLInputElement>("#bubble-transparency")!;
const bubbleTransparencyValue = document.querySelector<HTMLOutputElement>("#bubble-transparency-value")!;

function showBubbleAppearance() {
  const { style, transparency } = readBubbleAppearance();
  bubbleStyle.value = style;
  bubbleTransparency.value = String(transparency);
  bubbleTransparency.disabled = style !== "glass";
  bubbleTransparencyValue.value = bubbleTransparency.value + "%";
  bubbleTransparency.setAttribute("aria-valuetext", bubbleTransparencyValue.value);
}

showBubbleAppearance();
window.addEventListener("storage", (event) => {
  if (event.key === BUBBLE_STYLE_KEY || event.key === BUBBLE_TRANSPARENCY_KEY || event.key === null) {
    showBubbleAppearance();
  }
});
bubbleStyle.addEventListener("change", () => {
  localStorage.setItem(BUBBLE_STYLE_KEY, bubbleStyle.value);
  showBubbleAppearance();
});
bubbleTransparency.addEventListener("input", () => {
  localStorage.setItem(BUBBLE_TRANSPARENCY_KEY, bubbleTransparency.value);
  showBubbleAppearance();
});

function showActions(container: HTMLElement, actions: Motion[]) {
  // 知らせは、ボタンがある画面の下に出す
  const say = (text: string) => ((container.closest("#debug") ? debugStatus : status).textContent = text);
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
        say(`「${action.label}」を送信しました`);
      } catch (error) {
        console.error(error);
        say("動きを再生できませんでした");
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

// ---- NEMU. の大きさ（%）。NEMU. のウィンドウと同じ localStorage を書きかえると、NEMU. が storage のイベントで合わせる（main.ts の SIZE_KEY） ----
const SIZE_KEY = "nemu.size";
const sizeSlider = document.querySelector<HTMLInputElement>("#nemu-size")!;
const sizeValue = document.querySelector<HTMLOutputElement>("#nemu-size-value")!;
function showSize() {
  const saved = Number(localStorage.getItem(SIZE_KEY));
  if (saved) sizeSlider.value = String(saved);
  sizeValue.textContent = `${sizeSlider.value}%`;
}
showSize();
window.addEventListener("storage", (event) => {
  if (event.key === SIZE_KEY) showSize();
});
sizeSlider.addEventListener("input", () => {
  sizeValue.textContent = `${sizeSlider.value}%`;
  localStorage.setItem(SIZE_KEY, sizeSlider.value);
});

// ---- グラフィック（#346）：アンチエイリアス。NEMU. のウィンドウと同じ localStorage を書きかえ、NEMU. は次に起動したときに読む（graphics.ts） ----
const antialiasSwitch = document.querySelector<HTMLInputElement>("#antialias")!;
const showAntialias = () => (antialiasSwitch.checked = readAntialias());
showAntialias();
window.addEventListener("storage", (event) => {
  if (event.key === ANTIALIAS_KEY || event.key === null) showAntialias();
});
antialiasSwitch.addEventListener("change", () => localStorage.setItem(ANTIALIAS_KEY, antialiasSwitch.checked ? "on" : "off"));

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
  debugStatus.textContent = on ? "動きの名前を出しました" : "動きの名前を消しました";
});

// ---- 地面認識モード（#332）。NEMU. のウィンドウと同じ localStorage を書きかえると、NEMU. が storage のイベントで合わせる（main.ts の GROUND_MODE_KEY） ----
const GROUND_MODE_KEY = "nemu.groundMode";
const GROUND_VIEW_KEY = "nemu.groundView";
const groundModeSwitch = document.querySelector<HTMLInputElement>("#ground-mode")!;
const groundViewSwitch = document.querySelector<HTMLInputElement>("#ground-view")!;
const showGround = () => {
  groundModeSwitch.checked = localStorage.getItem(GROUND_MODE_KEY) === "on";
  groundViewSwitch.checked = localStorage.getItem(GROUND_VIEW_KEY) === "on";
  // 地面の表示は、地面認識モードの中の設定
  groundViewSwitch.disabled = !groundModeSwitch.checked;
};
showGround();
window.addEventListener("storage", (event) => {
  if (event.key === GROUND_MODE_KEY || event.key === GROUND_VIEW_KEY) showGround();
});
window.addEventListener("focus", showGround);
groundModeSwitch.addEventListener("change", () => {
  localStorage.setItem(GROUND_MODE_KEY, groundModeSwitch.checked ? "on" : "off");
  showGround();
});
groundViewSwitch.addEventListener("change", () => {
  localStorage.setItem(GROUND_VIEW_KEY, groundViewSwitch.checked ? "on" : "off");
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
  { id: "a", label: "紫シルエット" },
  { id: "b", label: "白シルエット" },
  { id: "c", label: "フードの顔" },
  { id: "d", label: "ターミナル" },
];
async function showAppIcons() {
  const container = document.querySelector<HTMLElement>("#app-icons")!;
  const current = desktop ? await invoke<string>("app_icon").catch(() => "a") : "a";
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
void setupRoutines(status, chosenBrainId, debugStatus);
void setupMemoryView(status);
// クリックを試す（デバッグ用）：始めると、デスクトップで押した場所を NEMU. が押しに行く（src-tauri/src/ai/mod.rs の start_manual）
for (const [selector, command, done] of [
  ["#manual-start", "ai_manual_start", "始めました。デスクトップの押してほしい場所をクリックしてください（右クリックで終わる）"],
  ["#manual-stop", "ai_manual_stop", "終えました"],
] as const) {
  const button = document.querySelector<HTMLButtonElement>(selector)!;
  button.disabled = !desktop;
  button.addEventListener("click", async () => {
    try {
      await invoke(command);
      debugStatus.textContent = done;
    } catch (error) {
      debugStatus.textContent = String(error);
    }
  });
}
for (const [selector, group] of MOTION_PANELS) {
  showActions(document.querySelector<HTMLElement>(selector)!, MOTIONS.filter((m) => m.group === group));
}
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
  debugStatus.textContent = "動きを試すには NEMU. のデスクトップ版を開いてください。";
}
