// NEMU. とのチャットの画面（#139）。右クリックで開くウィンドウ（settings.html）の最初の画面。
// 返事を作るのはバックエンドの src-tauri/src/chat/（#138・#142）。返事は少しずつ届き（chat-delta）、途中で止められる。
// ブラウザで開いたとき（npm run dev）は chat-mock.ts が返事をする。
// やりとりは localStorage に残し、次に開いたときも続きから見られる（頭脳の CLI は起動しっぱなしで、会話を覚えている）。
// 返事の途中で画面を閉じても、バックエンドは返事を作り続ける。開いたときに chat_status で途中と届いた返事を受け取る（#148）。
// 入力欄の右下のボタンで、頭脳・モデル・エフォート（考える深さ）を選べる（#159）。モデルの候補は CLI から取る（chat_models）。

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { mockBrains, mockModels, mockReply, mockStop } from "./chat-mock";
import { icon } from "./icons";
import { renderMarkdown } from "./markdown";
import { setupTasks } from "./tasks";

type Setup = { model: string | null; effort: string | null };
/** 頭脳にできる AI の CLI（chat/ の Brain と同じ） */
export type BrainInfo = { id: string; label: string; installed: boolean; defaultSetup: Setup };
/** 頭脳のモデルの候補（chat/ の ModelInfo と同じ） */
export type ModelInfo = {
  id: string;
  label: string;
  description: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
};
type Turn = { from: "user" | "nemu"; text: string; failed?: boolean; stopped?: boolean };
/** chat/ の Answer と同じ */
type Answer = { text: string; stopped: boolean; failed: boolean };
/** chat/ の ChatStatus と同じ */
type ChatStatus = { busy: boolean; partial: string; done: Answer[]; forgot: string[] };

const HISTORY_KEY = "nemu.chat.history";
const BRAIN_KEY = "nemu.chat.brain";
/** 頭脳ごとに選んだモデルとエフォート（後ろに頭脳の id を付ける） */
const MODEL_KEY = "nemu.chat.model.";
const EFFORT_KEY = "nemu.chat.effort.";
/** 残しておくやりとりの数 */
const KEEP = 100;

const desktop = isTauri();
const list = document.querySelector<HTMLOListElement>("#messages")!;
const form = document.querySelector<HTMLFormElement>("#composer")!;
const input = document.querySelector<HTMLTextAreaElement>("#input")!;
const sendButton = document.querySelector<HTMLButtonElement>("#send")!;
const modelButton = document.querySelector<HTMLButtonElement>("#model-button")!;
const modelName = document.querySelector<HTMLElement>("#model-name")!;
const modelMenu = document.querySelector<HTMLElement>("#model-menu")!;
const brainList = document.querySelector<HTMLElement>("#brains")!;
const confirmCard = document.querySelector<HTMLElement>("#confirm")!;
const confirmText = document.querySelector<HTMLElement>("#confirm-text")!;
/** ブラウザのダミーで、確認を待っている質問 */
let mockQuestion: string | null = null;

let history: Turn[] = load();
let brains: BrainInfo[] = [];
/** 頭脳ごとのモデルの候補。取れなかったときはエラーの文 */
const models = new Map<string, ModelInfo[] | string>();
let waiting = false;
/** 返事の途中まで届いた文字 */
let partial = "";

function load(): Turn[] {
  try {
    const turns = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(turns) ? turns : [];
  } catch {
    return [];
  }
}

function save() {
  history = history.slice(-KEEP);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

function bubble(turn: Turn): HTMLLIElement {
  const item = document.createElement("li");
  item.className = `message from-${turn.from}${turn.failed ? " failed" : ""}`;
  if (turn.from === "nemu") {
    const face = document.createElement("span");
    face.className = "avatar";
    face.setAttribute("aria-hidden", "true");
    item.append(face);
  }
  // NEMU. の返事は Markdown と数式で見せる（markdown.ts）。考え中・失敗・使う人の発言は、そのままの文字
  const rich = turn.from === "nemu" && !turn.failed && turn.text !== "";
  const text = document.createElement(rich ? "div" : "p");
  if (rich) {
    text.className = "md";
    renderMarkdown(text, turn.text);
  } else {
    text.textContent = turn.text;
  }
  if (turn.stopped) {
    const note = document.createElement("small");
    note.className = "stopped-note";
    note.textContent = "（ここで止めたよ）";
    text.append(note);
  }
  item.append(text);
  return item;
}

function render() {
  list.replaceChildren();
  if (history.length === 0) {
    list.append(bubble({ from: "nemu", text: "やあ、NEMU. だよ。なにか話しかけてね！" }));
  }
  for (const turn of history) list.append(bubble(turn));
  if (waiting && partial) {
    // 返事の途中。届いたところまで出す
    list.append(bubble({ from: "nemu", text: partial }));
  } else if (waiting) {
    const item = bubble({ from: "nemu", text: "" });
    item.classList.add("thinking");
    item.querySelector("p")!.innerHTML = "<span></span><span></span><span></span>";
    item.setAttribute("aria-label", "NEMU. が考えています");
    list.append(item);
  }
  list.scrollTop = list.scrollHeight;
}

/** 選ばれている頭脳。選んでいなければ、入っているものの最初 */
function chosenBrain(): BrainInfo | undefined {
  const saved = localStorage.getItem(BRAIN_KEY);
  return brains.find((b) => b.id === saved && b.installed) ?? brains.find((b) => b.installed);
}

/** 選ばれている頭脳の id（ルーティンを試すときにも使う） */
export function chosenBrainId(): string | null {
  return chosenBrain()?.id ?? null;
}

function chooseBrain(id: string) {
  localStorage.setItem(BRAIN_KEY, id);
  showBrains();
}

function showBrains() {
  const chosen = chosenBrain();
  void showModels();
  brainList.replaceChildren();
  for (const brain of brains) {
    const label = document.createElement("label");
    label.className = "choice";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "brain";
    radio.value = brain.id;
    radio.checked = brain.id === chosen?.id;
    radio.disabled = !brain.installed;
    radio.addEventListener("change", () => chooseBrain(brain.id));
    const name = document.createElement("span");
    name.className = "choice-name";
    name.textContent = brain.label;
    const note = document.createElement("span");
    note.className = "choice-note";
    note.textContent = brain.installed ? "この PC に入っています" : "見つかりません";
    label.append(radio, name, note);
    brainList.append(label);
  }
}

/** 頭脳ごとの、取りにいっている途中のモデルの候補（返ってくる前に同じ頭脳をまた選んでも、CLI を重ねて起動しない。#195） */
const loading = new Map<string, Promise<ModelInfo[] | string>>();

/** いまの頭脳のモデルの候補。まだ取っていなければ CLI に聞く（初めては数秒かかる） */
async function modelsOf(brain: string): Promise<ModelInfo[] | string> {
  const known = models.get(brain);
  if (known) return known;
  let pending = loading.get(brain);
  if (!pending) {
    pending = (
      desktop
        ? invoke<ModelInfo[]>("chat_models", { brain }).catch((error) => String(error))
        : mockModels(brain)
    ).finally(() => loading.delete(brain));
    loading.set(brain, pending);
  }
  const list = await pending;
  // 失敗も覚えておき、理由をメニューに出す（メニューを開き直すと、もう一度聞く）
  models.set(brain, list);
  return list;
}

/** 保存したモデル、NEMU. の既定、CLI の既定の順で、使えるモデルを選ぶ。 */
function chosenModel(brain: BrainInfo, list: ModelInfo[]): ModelInfo | undefined {
  const saved = localStorage.getItem(MODEL_KEY + brain.id);
  return list.find((m) => m.id === saved) ?? list.find((m) => m.id === brain.defaultSetup.model)
    ?? list.find((m) => m.isDefault) ?? list[0];
}

/** 右下のボタンの文字と、開いているならメニューを、いまの選び方に合わせる。候補をまだ取っていなければ取る */
async function showModels() {
  const brain = chosenBrain()?.id;
  if (brain && !models.has(brain)) {
    showPicker();
    await modelsOf(brain);
  }
  showPicker();
}

function showPicker() {
  const brain = chosenBrain();
  const list = brain ? models.get(brain.id) : undefined;
  if (!brain) modelName.textContent = "AI の CLI がありません";
  else if (list === undefined) modelName.textContent = "読み込み中…";
  else if (typeof list === "string" || list.length === 0) modelName.textContent = brain.label;
  else {
    const model = chosenModel(brain, list);
    const effort = chosenSetup(brain).effort;
    modelName.textContent = [model ? model.label : brain.label, effort].filter(Boolean).join(" · ");
  }
  modelButton.title = brain ? `頭脳：${brain.label}` : "";
  if (!modelMenu.hidden) renderMenu();
}

/** メニューの1つの選択肢。押すと pick を呼ぶ（null なら押せない）。note はマウスを乗せると出る */
function menuItem(className: string, title: string, note: string, checked: boolean, pick: (() => void) | null) {
  const item = document.createElement("button");
  item.type = "button";
  item.className = className;
  item.setAttribute("role", "menuitemradio");
  item.setAttribute("aria-checked", String(checked));
  item.textContent = title;
  if (note) item.title = note;
  if (pick) item.addEventListener("click", pick);
  else item.disabled = true;
  return item;
}

function menuRow(className: string, items: HTMLElement[]): HTMLElement {
  const row = document.createElement("div");
  row.className = className;
  row.setAttribute("role", "group");
  row.append(...items);
  return row;
}

function menuText(className: string, text: string): HTMLElement {
  const element = document.createElement("div");
  element.className = className;
  element.textContent = text;
  return element;
}

/** メニューの中身：上に頭脳の切り替え、まんなかにモデル、下にエフォート */
function renderMenu() {
  const brain = chosenBrain();
  const parts: HTMLElement[] = [
    menuRow(
      "menu-brains",
      brains.map((b) =>
        menuItem(
          "menu-brain",
          b.label,
          b.installed ? "" : "この PC に見つかりません",
          b.id === brain?.id,
          b.installed ? () => chooseBrain(b.id) : null,
        ),
      ),
    ),
  ];
  const list = brain ? models.get(brain.id) : undefined;
  if (!brain || list === undefined) {
    parts.push(menuText("menu-note", brain ? "モデルを読み込み中…" : "AI の CLI を入れてログインしてね"));
  } else if (typeof list === "string" || list.length === 0) {
    const why = typeof list === "string" ? `モデルの一覧を読めなかった（${list}）。` : "";
    const { model, effort } = chosenSetup(brain);
    parts.push(menuText("menu-note", [why, model, effort].filter(Boolean).join(" ")));
  } else {
    const model = chosenModel(brain, list);
    for (const m of list) {
      parts.push(
        menuItem("menu-item", m.label, m.description, m.id === model?.id, () => {
          localStorage.setItem(MODEL_KEY + brain.id, m.id);
          showPicker();
        }),
      );
    }
    const efforts = model?.efforts ?? [];
    if (efforts.length > 0) {
      const chosen = chosenSetup(brain).effort ?? "";
      const auto = model?.defaultEffort ? `CLI の既定（${model.defaultEffort}）` : "CLI の既定";
      const chips = [["", "自動", auto], ...efforts.map((e) => [e, e, ""])].map(([value, label, note]) =>
        menuItem("effort", label, note, chosen === value, () => {
          localStorage.setItem(EFFORT_KEY + brain.id, value);
          showPicker();
        }),
      );
      const row = menuRow("efforts", chips);
      row.title = "エフォート（考える深さ）";
      parts.push(row);
    }
  }
  modelMenu.replaceChildren(...parts);
}

function openMenu(open: boolean) {
  modelMenu.hidden = !open;
  modelButton.setAttribute("aria-expanded", String(open));
  if (open) {
    // 前に読めなかった頭脳は、開くたびにもう一度聞く
    const brain = chosenBrain()?.id;
    if (brain && typeof models.get(brain) === "string") {
      models.delete(brain);
      void showModels();
    }
    renderMenu();
    modelMenu.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }
}

/** 空文字は「自動」を選んだ記録。初回は、モデルが対応していれば high にする。 */
function chosenSetup(brain: BrainInfo | undefined): Setup {
  if (!brain) return { model: null, effort: null };
  const list = models.get(brain.id);
  const info = Array.isArray(list) ? chosenModel(brain, list) : undefined;
  const savedModel = localStorage.getItem(MODEL_KEY + brain.id);
  const model = info?.id ?? savedModel ?? brain.defaultSetup.model;
  const savedEffort = localStorage.getItem(EFFORT_KEY + brain.id);
  const effort = savedEffort ?? (info || model === brain.defaultSetup.model ? brain.defaultSetup.effort : null);
  return { model, effort: effort && (!info || info.efforts.includes(effort)) ? effort : null };
}

/** 送るボタンと止めるボタンを切り替える */
function showWaiting(on: boolean) {
  waiting = on;
  sendButton.replaceChildren(icon(on ? "stop" : "send"));
  sendButton.setAttribute("aria-label", on ? "返事を止める" : "送る");
  sendButton.classList.toggle("stop", on);
}

async function send(text: string) {
  history.push({ from: "user", text });
  save();
  partial = "";
  showWaiting(true);
  render();
  try {
    if (desktop) {
      // 返事は chat-done のあとに chat_status で受け取る（画面を閉じても届くように）
      const brain = chosenBrain();
      await invoke("chat_send", { brain: brain?.id ?? null, ...chosenSetup(brain), text });
    } else {
      let sent = "";
      const reply = await mockReply(text, (delta) => onDelta((sent += delta)));
      if (reply.text || !reply.stopped) {
        history.push({ from: "nemu", text: reply.text, stopped: reply.stopped });
      }
      // 操作を頼まれたら（PC の操作は NEMU. が自分で判断して任せる。#187）、少しして「送っていい？」の確認を出す
      if (/送|押|かけ|開い/.test(text)) {
        window.setTimeout(() => {
          mockQuestion = "「送信」を押していい？";
          void showConfirm();
        }, 1500);
      }
    }
  } catch (error) {
    console.error(error);
    history.push({ from: "nemu", text: error instanceof Error ? error.message : String(error), failed: true });
  } finally {
    if (desktop) {
      await collect();
    } else {
      partial = "";
      showWaiting(false);
      save();
      render();
    }
    input.focus();
  }
}

/** バックエンドから、届いた返事と、いま考えているかを受け取って出す */
async function collect() {
  const status = await invoke<ChatStatus>("chat_status").catch((error) => {
    console.error(error);
    return { busy: false, partial: "", done: [], forgot: [] } as ChatStatus;
  });
  // 忘れたこと（閉じているあいだに忘れた分も）を先に記録から消す（外部監査⑬）
  if (status.forgot.length > 0) forgetTurns(status.forgot);
  for (const answer of status.done) {
    history.push({ from: "nemu", text: answer.text, stopped: answer.stopped, failed: answer.failed });
  }
  partial = status.busy ? status.partial : "";
  showWaiting(status.busy);
  save();
  render();
}

/** 返事の途中。all はそこまでに届いた全部 */
function onDelta(all: string) {
  if (!waiting) return;
  partial = all;
  render();
}

/** いまカードに出している確認の番号 */
let confirmId: number | null = null;

/** 取り消せない操作の前の確認（#164）。待っている質問があれば、カードを出す */
async function showConfirm() {
  const pending = desktop
    ? await invoke<{ id: number; question: string } | null>("ai_confirm_status").catch(() => null)
    : mockQuestion ? { id: 0, question: mockQuestion } : null;
  confirmCard.hidden = !pending;
  confirmText.textContent = pending?.question ?? "";
  // 答えは、いまカードに出している確認の番号に返す（同時に別の確認が来ても取り違えない）
  confirmId = pending?.id ?? null;
  if (pending) document.querySelector<HTMLButtonElement>("#confirm-ok")!.focus();
}

async function answerConfirm(ok: boolean) {
  const question = confirmText.textContent;
  const id = confirmId;
  confirmCard.hidden = true;
  confirmId = null;
  history.push({ from: "user", text: ok ? `OK（${question}）` : `やめて（${question}）` });
  save();
  render();
  if (desktop) {
    if (id !== null) await invoke("ai_confirm", { id, ok }).catch(console.error);
    // ほかにも待っている確認があれば、次のカードを出す
    await showConfirm();
  } else {
    mockQuestion = null;
    history.push({ from: "nemu", text: ok ? "（ブラウザのダミー）押したよ！" : "（ブラウザのダミー）押さずにやめたよ" });
    save();
    render();
  }
}

/** 返事の途中で止める */
function stop() {
  if (desktop) void invoke("chat_stop").catch(console.error);
  else mockStop();
}

/** 入力欄の高さを、中の文字に合わせる（5 行まで） */
function fitInput() {
  input.style.height = "auto";
  // scrollHeight は枠線をふくまないので、上下の枠線（1px ずつ）を足す。足さないとスクロールバーが出る
  const height = input.scrollHeight + 2;
  input.style.height = `${Math.min(height, 120)}px`;
  input.style.overflowY = height > 120 ? "auto" : "hidden";
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (waiting) {
    stop();
    return;
  }
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  fitInput();
  void send(text);
});
input.addEventListener("input", fitInput);
document.querySelector("#confirm-ok")!.addEventListener("click", () => void answerConfirm(true));
document.querySelector("#confirm-cancel")!.addEventListener("click", () => void answerConfirm(false));
modelButton.addEventListener("click", () => openMenu(modelMenu.hidden));
// メニューの外を押すか Esc で閉じる
document.addEventListener("pointerdown", (event) => {
  if (!modelMenu.hidden && !(event.target instanceof Node && modelButton.parentElement!.contains(event.target))) {
    openMenu(false);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !modelMenu.hidden) {
    openMenu(false);
    modelButton.focus();
  }
});
input.addEventListener("keydown", (event) => {
  // Enter で送る。Shift+Enter で改行。日本語入力の変換を決める Enter では送らない
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

/**
 * NEMU. が忘れたこと（chat/ の forgot。chat_status の forgot で届く）を、チャットの記録からも消す（外部監査⑬）。
 * そのことばをふくむやりとりを消し、忘れたことと、会話の流れを新しくしたことを 1 行残す
 */
function forgetTurns(words: string[]) {
  const before = history.length;
  history = history.filter((turn) => !words.some((word) => turn.text.includes(word)));
  const gone = before - history.length;
  history.push({
    from: "nemu",
    text: `（忘れたよ。${gone > 0 ? `チャットの記録から ${gone} 件消して、` : ""}話の流れも新しくしたよ）`,
  });
  save();
  render();
}

/** チャットの記録と NEMU. の記憶を消す（設定画面のボタン）。消せなかったらエラーを投げる */
export async function clearChat() {
  if (desktop) await invoke("chat_forget");
  history = [];
  save();
  render();
}

export async function setupChat() {
  if (desktop) {
    await listen<{ all: string }>("chat-delta", (event) => onDelta(event.payload.all));
    await listen("chat-done", () => void collect());
    await listen("ai-confirm", () => void showConfirm());
    await showConfirm();
    await setupTasks();
    // 閉じているあいだに届いた返事と、考えている途中なら、その続き
    await collect();
  } else {
    render();
  }
  input.focus();
  brains = desktop ? await invoke<BrainInfo[]>("chat_brains").catch(() => []) : mockBrains();
  showBrains();
}
