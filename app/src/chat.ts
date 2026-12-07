// NEMU. とのチャットの画面（#139）。右クリックで開くウィンドウ（settings.html）の最初の画面。
// 返事を作るのはバックエンドの src-tauri/src/chat.rs（#138）。ブラウザで開いたとき（npm run dev）は chat-mock.ts が返事をする。
// やりとりは localStorage に残し、次に開いたときも続きから見られる。

import { invoke, isTauri } from "@tauri-apps/api/core";
import { mockBrains, mockReply } from "./chat-mock";

/** 頭脳にできる AI の CLI（chat.rs の Brain と同じ） */
export type BrainInfo = { id: string; label: string; installed: boolean };
type Turn = { from: "user" | "nemu"; text: string; failed?: boolean };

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

let history: Turn[] = load();
let brains: BrainInfo[] = [];
let waiting = false;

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
  item.append(text);
  return item;
}

function render() {
  list.replaceChildren();
  if (history.length === 0) {
    list.append(bubble({ from: "nemu", text: "やあ、NEMU. だよ。なにか話しかけてね！" }));
  }
  for (const turn of history) list.append(bubble(turn));
  if (waiting) {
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

async function send(text: string) {
  const past = history.filter((t) => !t.failed);
  history.push({ from: "user", text });
  save();
  waiting = true;
  sendButton.disabled = true;
  render();
  try {
    const answer = desktop
      ? await invoke<string>("chat_send", {
          brain: chosenBrain()?.id ?? null,
          text,
          history: past.map(({ from, text }) => ({ from, text })),
        })
      : await mockReply(text);
    history.push({ from: "nemu", text: answer });
  } catch (error) {
    console.error(error);
    history.push({ from: "nemu", text: error instanceof Error ? error.message : String(error), failed: true });
  } finally {
    waiting = false;
    sendButton.disabled = false;
    save();
    render();
    input.focus();
  }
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
  const text = input.value.trim();
  if (!text || waiting) return;
  input.value = "";
  fitInput();
  void send(text);
});
input.addEventListener("input", fitInput);
input.addEventListener("keydown", (event) => {
  // Enter で送る。Shift+Enter で改行。日本語入力の変換を決める Enter では送らない
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

/** チャットの記録を消す（設定画面のボタン） */
export function clearChat() {
  history = [];
  save();
  render();
}

export async function setupChat() {
  render();
  input.focus();
  brains = desktop ? await invoke<BrainInfo[]>("chat_brains").catch(() => []) : mockBrains();
  showBrains();
}
