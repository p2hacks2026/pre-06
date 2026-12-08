// デバッグ用の画面の「AI の代わりに操作する」：AI の CLI を起動せずに、AI に任せたときの道具を人が呼ぶ。
// 道具の名前と引数は、AI が MCP で送るのと同じ（src-tauri/src/hand.rs）。NEMU. は AI に任せたときと同じように動く。
import { invoke, isTauri } from "@tauri-apps/api/core";

type Answer = { text: string; image: string | null };

/** 道具の名前と、選んだときに引数の欄に入れる見本 */
const TOOLS: [string, object][] = [
  ["list_windows", {}],
  ["read_screen", { window: 1 }],
  ["see", {}],
  ["click", { id: 1 }],
  ["type_text", { id: 1, text: "", submit: false }],
  ["click_at", { x: 0, y: 0 }],
  ["type_here", { text: "", submit: false }],
  ["press_key", { key: "enter" }],
  ["scroll", { direction: "down" }],
  ["open_app", { name: "メモ帳" }],
  ["click_start", {}],
  ["find_files", { query: "" }],
  ["open_files", { paths: [] }],
];

export function setupManualAi() {
  const desktop = isTauri();
  const tools = document.querySelector<HTMLElement>("#manual-tools")!;
  const args = document.querySelector<HTMLTextAreaElement>("#manual-args")!;
  const state = document.querySelector<HTMLElement>("#manual-state")!;
  const image = document.querySelector<HTMLImageElement>("#manual-image")!;
  const answer = document.querySelector<HTMLOListElement>("#manual-answer")!;
  const send = document.querySelector<HTMLButtonElement>("#manual-send")!;
  let tool = "list_windows";
  /** 返事を出した道具（行を押したときに、何を呼ぶかを決める） */
  let answered = "";

  const buttons = new Map<string, HTMLButtonElement>();
  for (const [name, sample] of TOOLS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action";
    button.textContent = name;
    button.addEventListener("click", () => choose(name, sample));
    buttons.set(name, button);
    tools.append(button);
  }

  function choose(name: string, values: object) {
    tool = name;
    for (const [n, b] of buttons) b.setAttribute("aria-pressed", String(n === name));
    args.value = Object.keys(values).length ? JSON.stringify(values) : "";
  }

  async function call(name: string, values: object) {
    choose(name, values);
    send.disabled = true;
    state.textContent = `${name} を呼んでいます…`;
    const started = performance.now();
    try {
      const result = await invoke<Answer>("ai_manual_call", { name, args: values });
      state.textContent = `${name}：${((performance.now() - started) / 1000).toFixed(1)} 秒`;
      answered = name;
      showAnswer(result.text, false);
      if (result.image) {
        image.src = `data:image/jpeg;base64,${result.image}`;
        image.hidden = false;
      } else if (name !== "click_at") {
        // click_at は続けて画像を押せるように、前の画像を残す
        image.hidden = true;
      }
    } catch (error) {
      state.textContent = `${name}：うまくいかなかった`;
      showAnswer(String(error), true);
    } finally {
      send.disabled = false;
    }
  }

  function showAnswer(text: string, error: boolean) {
    answer.replaceChildren();
    for (const line of text.split("\n")) {
      if (!line) continue;
      const item = document.createElement("li");
      item.textContent = line;
      if (error) item.className = "error";
      else if (/^\d+ /.test(line)) item.dataset.pick = "";
      answer.append(item);
    }
  }

  // 返事の行を押す：ウィンドウの一覧ならそのウィンドウを読む。入れられるものなら type_text を用意し、ほかは押す
  answer.addEventListener("click", (event) => {
    const line = (event.target as HTMLElement).closest<HTMLLIElement>("li[data-pick]")?.textContent;
    const match = line?.match(/^(\d+) (\S+)/);
    if (!match) return;
    const id = Number(match[1]);
    if (answered === "list_windows") {
      void call("read_screen", { window: id });
    } else if (match[2] === "textbox" || match[2] === "combobox") {
      choose("type_text", { id, text: "", submit: false });
      args.focus();
    } else {
      void call("click", { id });
    }
  });

  // see の画像を押す：画像のピクセル（AI が見る大きさ）に直して click_at
  image.addEventListener("click", (event) => {
    const box = image.getBoundingClientRect();
    const x = Math.round(((event.clientX - box.left) / box.width) * image.naturalWidth);
    const y = Math.round(((event.clientY - box.top) / box.height) * image.naturalHeight);
    void call("click_at", { x, y });
  });

  send.addEventListener("click", () => {
    let values: object = {};
    try {
      if (args.value.trim()) values = JSON.parse(args.value);
    } catch {
      state.textContent = "引数が JSON になっていない";
      return;
    }
    void call(tool, values);
  });

  document.querySelector("#manual-start")!.addEventListener("click", async () => {
    try {
      await invoke("ai_manual_start");
      state.textContent = "始めました。道具を選んで「送る」を押してください（まずは list_windows）";
    } catch (error) {
      state.textContent = String(error);
    }
  });
  document.querySelector("#manual-stop")!.addEventListener("click", async () => {
    await invoke("ai_manual_stop");
    state.textContent = "終えました";
  });

  choose(tool, {});
  for (const b of document.querySelectorAll<HTMLButtonElement>(".manual-ai button")) b.disabled = !desktop;
  if (!desktop) state.textContent = "NEMU. のデスクトップ版で使えます";
}
