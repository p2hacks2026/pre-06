// 設定の画面の「NEMU. の記憶」（#165・#182）：NEMU. が覚えていることを層ごとに見て、1つずつ直す・忘れさせる。
// まとめて書き出す・全部忘れる・バックアップから戻すこともできる。
// 記憶はバックエンドの src-tauri/src/memory（アプリのデータのフォルダの memory.md）。言葉の意味は docs/memory.md。
// ブラウザで開いたとき（npm run dev）は、ダミーの記憶を localStorage に置く。

import { invoke, isTauri } from "@tauri-apps/api/core";

type Tier = "impression" | "semantic" | "episode" | "short";
/** memory/mod.rs の NoteView と同じ */
type Note = {
  id: string;
  tier: Tier;
  title: string;
  nemuOwned: boolean;
  text: string;
  origin: string | null;
  at: number;
  sourceLabel: string;
  count: number;
  strength: number;
  confidence: string;
  day: string | null;
  feeling: string | null;
  cues: string[];
  dormant: boolean;
  need: boolean | null;
  links: [string, string, number][];
};

const desktop = isTauri();
const MOCK_KEY = "nemu.memory.mock.v2";
const now = Math.floor(Date.now() / 1000);
const mock = (id: string, tier: Tier, title: string, text: string, more: Partial<Note> = {}): Note => ({
  id,
  tier,
  title,
  nemuOwned: false,
  text,
  origin: null,
  at: now - 3600,
  sourceLabel: "本人が言った",
  count: 1,
  strength: 2,
  confidence: "確か",
  day: null,
  feeling: null,
  cues: [],
  dormant: false,
  need: null,
  links: [],
  ...more,
});
const mockNotes: Note[] = [
  mock("i7", "impression", "印象", "夜にこつこつ作るのが好きな人", {
    sourceLabel: "推測",
    strength: 9.4,
    links: [
      ["u2", "夜に作業することが多い", 0.76],
      ["u3", "ゲームを作っている", 0.66],
    ],
  }),
  mock("c1", "semantic", "名前・呼び方", "名前はこうのすけ", { count: 2, strength: 3, confidence: "確定" }),
  mock("u2", "semantic", "使う人のこと（事実・好み）", "夜に作業することが多い", { sourceLabel: "推測", count: 3, strength: 4.1, cues: ["夜ふかし"] }),
  mock("u3", "semantic", "使う人のこと（事実・好み）", "ゲームを作っている", { count: 4, strength: 5.6, confidence: "確定" }),
  mock("u4", "semantic", "使う人のこと（事実・好み）", "猫を飼っていそう", { sourceLabel: "推測", confidence: "仮", strength: 1, dormant: true, need: false }),
  mock("p5", "episode", "使う人との約束", "発表の練習を聞く", { day: "26-12-08" }),
  mock("n6", "episode", "NEMU. 自身の思い出", "一緒にタイトル画面を作った", { nemuOwned: true, feeling: "うれしい", strength: 3 }),
  mock("e8", "short", "使う人の出来事", "ハッカソンの発表の準備をしている", { need: true }),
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

const saveMock = (notes: Note[]) => localStorage.setItem(MOCK_KEY, JSON.stringify(notes));

async function forget(note: Note, all: Note[]) {
  if (desktop) await invoke("memory_forget", { id: note.id });
  else saveMock(all.filter((n) => n !== note));
}

async function edit(note: Note, text: string, all: Note[]) {
  if (desktop) return invoke("memory_edit", { id: note.id, text });
  if (/パスワード|住所|病院/.test(text)) throw "それは覚えない決まりだよ";
  saveMock(all.map((n) => (n === note ? { ...n, text, sourceLabel: "本人が書いた", confidence: "確定" } : n)));
}

function when(at: number) {
  const d = new Date(at * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

const tiers: [Tier, string, string][] = [
  ["impression", "印象", "NEMU. から見たあなた。強く結びついた記憶のまとまりから生まれます"],
  ["semantic", "意味記憶", "繰り返されて確かになった事実・好み"],
  ["episode", "エピソード記憶", "いつ、何があったか"],
  ["short", "短期記憶", "今の会話のメモ。会話が終わると、大事なものが下の層に送られます"],
];

export async function setupMemoryView(status: HTMLElement) {
  const container = document.querySelector<HTMLElement>("#memory-list")!;

  async function render() {
    const notes = await load().catch((error) => {
      status.textContent = String(error);
      return [] as Note[];
    });
    container.replaceChildren();
    for (const [tier, title, about] of tiers) {
      const group = notes.filter((n) => n.tier === tier).sort((a, b) => Number(a.dormant) - Number(b.dormant) || b.strength - a.strength);
      const heading = el("h3", "memory-group", `${title}（${group.length}）`);
      heading.title = about;
      container.append(heading);
      if (group.length === 0) {
        container.append(el("p", "memory-empty", "まだありません"));
        continue;
      }
      const list = el("ul", "memory-notes");
      for (const note of group) list.append(row(note, notes));
      container.append(list);
    }
  }

  function row(note: Note, notes: Note[]) {
    const item = el("li", note.dormant ? "memory-dormant" : "");
    const main = el("div", "memory-main");
    const text = el("span", "memory-text", note.text);
    const facts = [
      note.title,
      note.day ? `日付 ${note.day}` : "",
      note.sourceLabel,
      `${note.count}回`,
      `濃さ ${note.strength}`,
      note.confidence,
      note.feeling ? `気持ち ${note.feeling}` : "",
      note.cues.length ? `きっかけ ${note.cues.join("・")}` : "",
      note.dormant ? "眠っている" : "",
      note.tier === "short" && note.need !== null ? (note.need ? "必要予想" : "不要予想") : "",
      when(note.at),
    ].filter(Boolean);
    const detail = el("small", "memory-facts", facts.join(" ・ "));
    main.append(text, detail);
    if (note.origin) main.append(el("small", "memory-facts", `元の記録：${note.origin}`));
    if (note.links.length) {
      main.append(el("small", "memory-facts", `つながり：${note.links.map(([, t, w]) => `${t}（重み ${w}）`).join("、")}`));
    }

    const fix = el("button", "text-button", "直す");
    fix.type = "button";
    fix.setAttribute("aria-label", `「${note.text}」を直す`);
    fix.addEventListener("click", () => {
      const input = document.createElement("input");
      input.className = "memory-edit";
      input.value = note.text;
      input.maxLength = 60;
      input.setAttribute("aria-label", "記憶の文");
      const save = async () => {
        const value = input.value.trim();
        if (!value || value === note.text) return void render();
        try {
          await edit(note, value, notes);
          status.textContent = "記憶を直しました";
        } catch (error) {
          status.textContent = String(error);
        }
        await render();
      };
      input.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "Enter") void save();
        if (event.key === "Escape") void render();
      });
      input.addEventListener("blur", () => void save());
      text.replaceWith(input);
      input.focus();
    });

    const drop = el("button", "text-button", "忘れる");
    drop.type = "button";
    drop.setAttribute("aria-label", `「${note.text}」を忘れる`);
    drop.addEventListener("click", async () => {
      try {
        await forget(note, notes);
        status.textContent = `「${note.text}」を忘れました`;
      } catch (error) {
        status.textContent = String(error);
      }
      await render();
    });
    item.append(main, fix, drop);
    return item;
  }

  // 書き出す
  document.querySelector("#memory-export")!.addEventListener("click", async () => {
    try {
      const path = desktop ? await invoke<string>("memory_export") : "（ブラウザでは書き出しません）";
      status.textContent = `記憶を書き出しました：${path}`;
    } catch (error) {
      status.textContent = String(error);
    }
  });

  // 全部忘れる：押すと「本当に忘れる」に変わり、もう一度押すと消す
  const forgetAll = document.querySelector<HTMLButtonElement>("#memory-forget-all")!;
  forgetAll.addEventListener("click", async () => {
    if (forgetAll.dataset.armed !== "yes") {
      forgetAll.dataset.armed = "yes";
      forgetAll.textContent = "本当に全部忘れる（もう一度押す）";
      setTimeout(() => {
        forgetAll.dataset.armed = "";
        forgetAll.textContent = "全部忘れる";
      }, 5000);
      return;
    }
    forgetAll.dataset.armed = "";
    forgetAll.textContent = "全部忘れる";
    try {
      if (desktop) await invoke("chat_forget");
      else saveMock([]);
      status.textContent = "記憶を全部忘れました";
    } catch (error) {
      status.textContent = String(error);
    }
    await render();
  });

  // バックアップから戻す
  const backups = document.querySelector<HTMLSelectElement>("#memory-backups")!;
  const restore = document.querySelector<HTMLButtonElement>("#memory-restore")!;
  async function showBackups() {
    const names = desktop ? await invoke<string[]>("memory_backups").catch(() => []) : ["memory-26-12-07.md"];
    backups.replaceChildren(
      ...names.map((name) => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name.replace(/^memory-(\d\d)-(\d\d)-(\d\d)\.md$/, "20$1/$2/$3 の記憶");
        return option;
      }),
    );
    backups.disabled = restore.disabled = names.length === 0;
  }
  restore.addEventListener("click", async () => {
    try {
      if (desktop) await invoke("memory_restore", { name: backups.value });
      else localStorage.removeItem(MOCK_KEY);
      status.textContent = "記憶をバックアップから戻しました";
    } catch (error) {
      status.textContent = String(error);
    }
    await render();
  });

  // チャットで覚えたり忘れたりしたあとに設定を開いたときも、新しい一覧にする
  const refresh = () => {
    if (document.activeElement?.classList.contains("memory-edit")) return;
    void render();
    void showBackups();
  };
  document.querySelector("#open-settings")!.addEventListener("click", refresh);
  window.addEventListener("focus", refresh);
  await render();
  await showBackups();
}
