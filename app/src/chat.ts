// NEMU. とのチャットの画面（#139）。右クリックで開くウィンドウ（settings.html）の最初の画面。
// 返事を作るのはバックエンドの src-tauri/src/chat.rs（#138・#142）。返事は少しずつ届き（chat-delta）、途中で止められる。
// ブラウザで開いたとき（npm run dev）は chat-mock.ts が返事をする。
// やりとりは localStorage に残し、次に開いたときも続きから見られる（頭脳の CLI は起動しっぱなしで、会話を覚えている）。
// 返事の途中で画面を閉じても、バックエンドは返事を作り続ける。開いたときに chat_status で途中と届いた返事を受け取る（#148）。

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { mockBrains, mockReply, mockStop } from "./chat-mock";

/** 頭脳にできる AI の CLI（chat.rs の Brain と同じ） */
export type BrainInfo = { id: string; label: string; installed: boolean };
type Turn = { from: "user" | "nemu"; text: string; failed?: boolean; stopped?: boolean };
/** chat.rs の Answer と同じ */
type Answer = { text: string; stopped: boolean; failed: boolean };
/** chat.rs の ChatStatus と同じ */
type ChatStatus = { busy: boolean; partial: string; done: Answer[] };

const HISTORY_KEY = "nemu.chat.history";
const BRAIN_KEY = "nemu.chat.brain";
/** 残しておくやりとりの数 */
const KEEP = 100;

const desktop = isTauri();
const list = document.querySelector<HTMLOListElement>("#messages")!;
const form = document.querySelector<HTMLFormElement>("#composer")!;
const input = document.querySelector<HTMLTextAreaElement>("#input")!;
const sendButton = document.querySelector<HTMLButtonElement>("#send")!;
const brainLabel = document.querySelector<HTMLElement>("#brain-label")!;
const brainList = document.querySelector<HTMLElement>("#brains")!;
const delegateButton = document.querySelector<HTMLButtonElement>("#delegate")!;
const confirmCard = document.querySelector<HTMLElement>("#confirm")!;
const confirmText = document.querySelector<HTMLElement>("#confirm-text")!;
/** ブラウザのダミーで、確認を待っている質問 */
let mockQuestion: string | null = null;

let history: Turn[] = load();
let brains: BrainInfo[] = [];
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
  const text = document.createElement("p");
  text.textContent = turn.text;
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

function showBrains() {
  const chosen = chosenBrain();
  brainLabel.textContent = chosen ? `頭脳：${chosen.label}` : "頭脳の AI の CLI が見つかりません";
  brainList.replaceChildren();
  for (const brain of brains) {
    const label = document.createElement("label");
    label.className = "brain";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "brain";
    radio.value = brain.id;
    radio.checked = brain.id === chosen?.id;
    radio.disabled = !brain.installed;
    radio.addEventListener("change", () => {
      localStorage.setItem(BRAIN_KEY, brain.id);
      showBrains();
    });
    const name = document.createElement("span");
    name.textContent = brain.label;
    const note = document.createElement("small");
    note.textContent = brain.installed ? "この PC に入っています" : "見つかりません";
    label.append(radio, name, note);
    brainList.append(label);
  }
}

/** 送るボタンと止めるボタンを切り替える */
function showWaiting(on: boolean) {
  waiting = on;
  delegateButton.disabled = on;
  sendButton.textContent = on ? "■" : "➤";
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
      await invoke("chat_send", { brain: chosenBrain()?.id ?? null, text });
    } else {
      let sent = "";
      const reply = await mockReply(text, (delta) => onDelta((sent += delta)));
      if (reply.text || !reply.stopped) {
        history.push({ from: "nemu", text: reply.text, stopped: reply.stopped });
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
    return { busy: false, partial: "", done: [] } as ChatStatus;
  });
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

// ---- AI に任せる（#164）：🖐 で、入力欄のことばを頼みごととして AI に任せる。NEMU. が専用の Chrome で操作する ----
async function delegate(text: string) {
  history.push({ from: "user", text: `🖐 任せる：${text}` });
  save();
  render();
  try {
    if (desktop) {
      await invoke("ai_delegate", { brain: chosenBrain()?.id ?? null, task: text });
    } else {
      // ブラウザのダミー：少しして「送っていい？」の確認を出す
      window.setTimeout(() => {
        mockQuestion = "「送信」を押していい？";
        void showConfirm();
      }, 1500);
    }
    history.push({ from: "nemu", text: "わかった、やってみるね。終わったら頭に「！」を出すから、クリックしてね" });
  } catch (error) {
    history.push({ from: "nemu", text: error instanceof Error ? error.message : String(error), failed: true });
  }
  save();
  render();
}

/** 取り消せない操作の前の確認（#164）。待っている質問があれば、カードを出す */
async function showConfirm() {
  const question = desktop ? await invoke<string | null>("ai_confirm_status").catch(() => null) : mockQuestion;
  confirmCard.hidden = !question;
  confirmText.textContent = question ?? "";
  if (question) document.querySelector<HTMLButtonElement>("#confirm-ok")!.focus();
}

async function answerConfirm(ok: boolean) {
  const question = confirmText.textContent;
  confirmCard.hidden = true;
  history.push({ from: "user", text: ok ? `OK（${question}）` : `やめて（${question}）` });
  save();
  render();
  if (desktop) {
    await invoke("ai_confirm", { ok }).catch(console.error);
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
delegateButton.addEventListener("click", () => {
  const text = input.value.trim();
  if (!text || waiting) {
    input.focus();
    return;
  }
  input.value = "";
  fitInput();
  void delegate(text);
});
document.querySelector("#confirm-ok")!.addEventListener("click", () => void answerConfirm(true));
document.querySelector("#confirm-cancel")!.addEventListener("click", () => void answerConfirm(false));
input.addEventListener("keydown", (event) => {
  // Enter で送る。Shift+Enter で改行。日本語入力の変換を決める Enter では送らない
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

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
    // 閉じているあいだに届いた返事と、考えている途中なら、その続き
    await collect();
  } else {
    render();
  }
  input.focus();
  brains = desktop ? await invoke<BrainInfo[]>("chat_brains").catch(() => []) : mockBrains();
  showBrains();
}
