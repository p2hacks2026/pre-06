import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const STORAGE_KEY = "nemu.cuePartners";
const GENERAL_TOPICS = [
  "好きなアーティストは？",
  "最近おいしかったものは？",
  "次の休みにどこへ行きたい？",
  "最近観てよかったものは？",
];

type Partner = { name: string; interest: string };
type Status = "off" | "on" | "unavailable";

function readPartners(): Partner[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(data)
      ? data.filter((row): row is Partner => typeof row?.name === "string" && typeof row?.interest === "string")
      : [];
  } catch {
    return [];
  }
}

export async function setupCueSettings(desktop: boolean) {
  const toggle = document.querySelector<HTMLButtonElement>("#cue-toggle")!;
  const form = document.querySelector<HTMLFormElement>("#cue-form")!;
  const savedLabel = document.querySelector<HTMLLabelElement>("#cue-saved-label")!;
  const saved = document.querySelector<HTMLSelectElement>("#cue-saved")!;
  const name = document.querySelector<HTMLInputElement>("#cue-name")!;
  const interest = document.querySelector<HTMLInputElement>("#cue-interest")!;
  const save = document.querySelector<HTMLInputElement>("#cue-save")!;
  const info = document.querySelector<HTMLElement>("#cue-status")!;
  if (!desktop) return;

  let status: Status = "off";
  let busy = false;
  let partners: Partner[] = [];

  function showStatus(next: Status) {
    status = next;
    toggle.textContent = status === "on" ? "カンペを無効にする" : "カンペを有効にする";
    info.textContent = status === "on" ? "カンペは有効です。" : status === "unavailable"
      ? "PC の出力またはマイクの音量を取得できません。Windows のサウンド設定を確認してください。" : "";
  }

  async function configure(topics: string[] | null) {
    if (busy) return false;
    busy = true;
    toggle.disabled = true;
    try {
      await invoke("configure_cue", { topics });
      form.hidden = true;
      form.reset();
      return true;
    } catch {
      info.textContent = "カンペの設定を変更できませんでした。";
      return false;
    } finally {
      busy = false;
      toggle.disabled = false;
    }
  }

  toggle.addEventListener("click", () => {
    if (status === "on") {
      void configure(null);
      return;
    }
    form.reset();
    partners = readPartners();
    saved.replaceChildren(new Option("選択してください", ""), ...partners.map((p, index) => new Option(p.name || p.interest, String(index))));
    savedLabel.hidden = partners.length === 0;
    form.hidden = false;
    name.focus();
  });

  saved.addEventListener("change", () => {
    const partner = saved.value === "" ? undefined : partners[Number(saved.value)];
    name.value = partner?.name ?? "";
    interest.value = partner?.interest ?? "";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const partner = { name: name.value.trim(), interest: interest.value.trim() };
    const keep = save.checked && Boolean(partner.name || partner.interest);
    const personalTopic = partner.interest
      ? `${partner.name ? `${partner.name}の好きなもの` : "相手の好きなもの"}「${partner.interest}」について、最近の話を聞いてみる？`
      : partner.name ? `${partner.name}が最近ハマっていることは？` : undefined;
    const topics = personalTopic ? [personalTopic, ...GENERAL_TOPICS] : GENERAL_TOPICS;
    if (await configure(topics) && keep) {
      const remaining = partners.filter((p) => partner.name ? p.name !== partner.name : p.name !== "" || p.interest !== partner.interest);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...remaining, partner]));
      } catch {
        info.textContent = "相手の情報を保存できませんでした。今回のカンペでは使えます。";
      }
    }
  });
  document.querySelector("#cue-skip")!.addEventListener("click", () => void configure(GENERAL_TOPICS));

  try {
    await listen<Status>("cue-status", ({ payload }) => showStatus(payload));
    showStatus(await invoke<Status>("cue_status"));
    toggle.disabled = false;
  } catch {
    info.textContent = "カンペの状態を取得できませんでした。";
  }
}
