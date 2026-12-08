import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { CueConfig, CuePartner, CueSnapshot } from "./cue-session";
import { makeCueTopics } from "./cue-topics";

const STORAGE_KEY = "nemu.cuePartners";

function readPartners(): CuePartner[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(data)) return [];

    const partners: CuePartner[] = [];
    for (const row of data) {
      if (typeof row?.name !== "string") continue;
      const features = typeof row.features === "string" ? row.features : row.interest;
      if (typeof features === "string") partners.push({ name: row.name, features });
    }
    return partners;
  } catch {
    return [];
  }
}

export async function setupCueSettings(desktop: boolean) {
  if (!desktop) return;
  const toggle = document.querySelector<HTMLButtonElement>("#cue-toggle")!;
  const edit = document.querySelector<HTMLButtonElement>("#cue-edit")!;
  const start = document.querySelector<HTMLButtonElement>("#cue-start")!;
  const form = document.querySelector<HTMLFormElement>("#cue-form")!;
  const savedLabel = document.querySelector<HTMLLabelElement>("#cue-saved-label")!;
  const saved = document.querySelector<HTMLSelectElement>("#cue-saved")!;
  const name = document.querySelector<HTMLInputElement>("#cue-name")!;
  const features = document.querySelector<HTMLTextAreaElement>("#cue-features")!;
  const save = document.querySelector<HTMLInputElement>("#cue-save")!;
  const info = document.querySelector<HTMLElement>("#cue-status")!;

  let snapshot: CueSnapshot | undefined;
  let busy = false;
  let partners: CuePartner[] = [];

  function showStatus(next: CueSnapshot) {
    if (snapshot && next.revision <= snapshot.revision) return;
    // 沈黙の通知が届いても、編集中の入力や案内はそのままにする。
    const before = snapshot;
    snapshot = next;
    if (before && Boolean(before.config) === Boolean(next.config) && before.unavailable === next.unavailable) return;
    toggle.textContent = next.config ? "カンペを終了する" : "カンペを有効にする";
    edit.hidden = !next.config;
    start.textContent = next.config ? "変更を反映" : "カンペを始める";
    const controls = "「！」をクリックするとカンペが出るよ。カンペをクリックすると次のお題に変わるよ。";
    const trigger = next.unavailable
      ? "音量を取得できません。NEMU. をクリックすると「！」が出ます。"
      : "NEMU. をクリックしても「！」を出せます。";
    info.textContent = next.config ? `${controls} ${trigger}` : "";
  }

  function openForm() {
    form.reset();
    partners = readPartners();
    saved.replaceChildren(
      new Option("選択してください", ""),
      ...partners.map((p, index) => new Option(p.name || p.features.split("\n")[0], String(index))),
    );
    savedLabel.hidden = partners.length === 0;
    name.value = snapshot?.config?.name ?? "";
    features.value = snapshot?.config?.features ?? "";
    save.checked = snapshot?.config?.save ?? false;
    form.hidden = false;
    name.focus();
  }

  async function configure(config: CueConfig | null) {
    if (busy) return false;
    busy = true;
    toggle.disabled = edit.disabled = start.disabled = true;
    try {
      await invoke("configure_cue", { config });
      form.hidden = true;
      return true;
    } catch {
      info.textContent = "カンペの設定を変更できませんでした。";
      return false;
    } finally {
      busy = false;
      toggle.disabled = edit.disabled = start.disabled = false;
    }
  }

  toggle.addEventListener("click", () => {
    if (snapshot?.config) void configure(null);
    else openForm();
  });
  edit.addEventListener("click", openForm);

  saved.addEventListener("change", () => {
    const partner = saved.value === "" ? undefined : partners[Number(saved.value)];
    name.value = partner?.name ?? "";
    features.value = partner?.features ?? "";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const partner = { name: name.value.trim(), features: features.value.trim() };
    const keep = save.checked && Boolean(partner.name || partner.features);
    const topics = makeCueTopics(partner.features);
    const previous = saved.value !== "" ? partners[Number(saved.value)] : snapshot?.config;
    if (await configure({ ...partner, topics, save: keep }) && keep) {
      const matches = (candidate: CuePartner, saved: CuePartner) => saved.name
        ? candidate.name === saved.name
        : candidate.name === "" && candidate.features === saved.features;
      const remaining = partners.filter(p => !(matches(p, partner) || (previous && matches(p, previous))));
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...remaining, partner]));
      } catch {
        info.textContent = "相手の情報を保存できませんでした。今回のカンペでは使えます。";
      }
    }
  });

  try {
    await listen<CueSnapshot>("cue-session", ({ payload }) => showStatus(payload));
    showStatus(await invoke<CueSnapshot>("cue_status"));
    toggle.disabled = false;
  } catch {
    info.textContent = "カンペの状態を取得できませんでした。";
  }
}
