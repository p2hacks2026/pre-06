// 設定の画面の「NEMU. の記憶」（#165）：NEMU. が覚えていることを一覧で見て、1つずつ忘れさせる。
// 記憶はバックエンドの src-tauri/src/memory.rs（アプリのデータのフォルダの memory.json）。チャットで「〜は忘れて」と言っても消える。
// ブラウザで開いたとき（npm run dev）は、ダミーの記憶を localStorage に置く。

import { invoke, isTauri } from "@tauri-apps/api/core";

/** memory.rs の NoteView と同じ */
type Note = { layer: "user" | "recent"; text: string; at: number };

const desktop = isTauri();
const MOCK_KEY = "nemu.memory.mock";
const now = Math.floor(Date.now() / 1000);
const mockNotes: Note[] = [
  { layer: "user", text: "名前はこうのすけ", at: now - 86400 * 2 },
  { layer: "user", text: "プリンが好き", at: now - 86400 },
  { layer: "recent", text: "ハッカソンの発表の準備をしている", at: now - 3600 },
];

async function load(): Promise<Note[]> {
  if (desktop) return invoke<Note[]>("memory_list");
  try {
    const saved = JSON.parse(localStorage.getItem(MOCK_KEY) ?? "null");
    return Array.isArray(saved) ? saved : mockNotes;
  } catch {
    return mockNotes;
  }
}

async function forget(note: Note, all: Note[]) {
  if (desktop) await invoke("memory_forget", { note });
  else localStorage.setItem(MOCK_KEY, JSON.stringify(all.filter((n) => n !== note)));
}

function when(at: number) {
  const d = new Date(at * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export async function setupMemoryView(status: HTMLElement) {
  const container = document.querySelector<HTMLElement>("#memory-list")!;

  async function render() {
    const notes = await load().catch((error) => {
      status.textContent = String(error);
      return [] as Note[];
    });
    container.replaceChildren();
    for (const [layer, title] of [
      ["user", "使う人のこと"],
      ["recent", "最近の出来事"],
    ] as const) {
      const group = notes.filter((n) => n.layer === layer).sort((a, b) => b.at - a.at);
      const heading = document.createElement("h3");
      heading.className = "memory-group";
      heading.textContent = `${title}（${group.length}）`;
      container.append(heading);
      if (group.length === 0) {
        const empty = document.createElement("p");
        empty.className = "memory-empty";
        empty.textContent = "まだ覚えていません";
        container.append(empty);
        continue;
      }
      const list = document.createElement("ul");
      list.className = "memory-notes";
      for (const note of group) {
        const item = document.createElement("li");
        const text = document.createElement("span");
        text.className = "memory-text";
        text.textContent = note.text;
        const date = document.createElement("small");
        date.textContent = when(note.at);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "text-button";
        button.textContent = "忘れる";
        button.setAttribute("aria-label", `「${note.text}」を忘れる`);
        button.addEventListener("click", async () => {
          try {
            await forget(note, notes);
            status.textContent = `「${note.text}」を忘れました`;
          } catch (error) {
            status.textContent = String(error);
          }
          await render();
        });
        item.append(text, date, button);
        list.append(item);
      }
      container.append(list);
    }
  }

  // チャットで覚えたり忘れたりしたあとに設定を開いたときも、新しい一覧にする
  document.querySelector("#open-settings")!.addEventListener("click", () => void render());
  window.addEventListener("focus", () => void render());
  await render();
}
