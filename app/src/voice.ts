// NEMU. の声（#343）。読み上げるのはバックエンド（src-tauri/src/voice.rs）。ここは、頼むところと設定の欄。docs/voice.md
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Emotion } from "./messages";
import { copilotSeenNote, type CopilotState } from "./consent";

/** 声を出すか（"off" なら出さない）。NEMU. のウィンドウと設定の画面で同じものを使う */
export const VOICE_ON_KEY = "nemu.voice.on";
/** 設定の画面の「聞く」で読むセリフ（録音してある。src-tauri/voice/presets.json） */
const TRY_LINE = "さっきの作業、終わったよ。";

type VoiceStyle = "neutral" | "sleepy" | "happy" | "awkward";
const STYLES: Record<Emotion, VoiceStyle> = {
  neutral: "neutral",
  happy: "happy",
  surprised: "happy",
  angry: "sleepy",
  relaxed: "sleepy",
  sad: "awkward",
};

type VoiceRequest =
  | { type: "configure"; enabled: boolean }
  | { type: "bubble"; text: string; style: VoiceStyle };

async function request(request: VoiceRequest) {
  if (isTauri()) await invoke("voice_request", { request }).catch(console.error);
}

export function voiceOn(): boolean {
  return localStorage.getItem(VOICE_ON_KEY) !== "off";
}

export function configureVoice(enabled: boolean) {
  return request({ type: "configure", enabled });
}

/** 吹き出しのセリフを読み上げる */
export async function speakText(text: string, emotion: Emotion = "neutral") {
  if (voiceOn() && text.trim()) await request({ type: "bubble", text, style: STYLES[emotion] });
}

/** 設定の画面の「声」の欄 */
export async function setupVoiceSettings() {
  const on = document.querySelector<HTMLInputElement>("#voice-on")!;
  const tryButton = document.querySelector<HTMLButtonElement>("#voice-try")!;
  const show = () => (on.checked = voiceOn());
  show();
  window.addEventListener("storage", (event) => {
    if (event.key === VOICE_ON_KEY || event.key === null) show();
  });
  on.addEventListener("change", () => {
    localStorage.setItem(VOICE_ON_KEY, on.checked ? "on" : "off");
    void configureVoice(on.checked);
    tryButton.disabled = !on.checked;
  });
  tryButton.addEventListener("click", () => void speakText(TRY_LINE));
  const available = isTauri() && (await invoke<boolean>("voice_available").catch(() => false));
  on.disabled = !available;
  tryButton.disabled = !available || !on.checked;
  setupCloudSettings(available);
  setupHearSettings();
  if (!available) document.querySelector("#voice-note")!.textContent = "この PC には、声を作るための Irodori-TTS が入っていません（入れ方は docs/voice.md）。";
}

type CloudFailure = { kind: "key" | "network" | "busy" | "credits"; reason: string };
type ServiceId = "irodori" | "elevenlabs" | "openai" | "google" | "azure";
type ServiceState = { id: Exclude<ServiceId, "irodori">; hasKey: boolean; fields: Record<string, string> };
type VoiceServices = { selected: ServiceId; services: ServiceState[]; lastError: CloudFailure | null; needsConsent: boolean };

/** 画面に出す声のサービスの名前 */
export const SERVICE_NAMES: Record<ServiceId, string> = {
  irodori: "この PC の声",
  elevenlabs: "ElevenLabs",
  openai: "OpenAI",
  google: "Google",
  azure: "Azure",
};

/** 声のサービスの最後の失敗を、使う人の言葉にする。失敗がなければ null */
export function cloudFailureText(failure: CloudFailure | null, service: ServiceId = "elevenlabs"): string | null {
  if (!failure) return null;
  const name = SERVICE_NAMES[service];
  const why = {
    key: "キーか声の設定がちがうようです。キー・声・モデルなどを確かめて、保存し直してください",
    network: `${name} につながりませんでした。少しあとでまた試します`,
    busy: `${name} が混んでいます。少しあとでまた試します`,
    credits: `${name} の使える量を超えました。30 分ほどあとでまた試します`,
  }[failure.kind];
  return `${name} で読めなかったので、この PC の声で話しています。${why}${failure.reason ? `（${failure.reason}）` : ""}。`;
}

/** 同意が要るサービスを選んで、まだ同意していないときの知らせ */
export function consentNeededText(service: ServiceId): string {
  return `AI との接続にまだ同意していないので、${SERVICE_NAMES[service]} にはつながず、この PC の声で話しています。設定の「AI との接続」で同意すると使えます。`;
}

/** 状態から、欄の下に出す知らせ。何もなければ null */
export function serviceStatusText(state: Pick<VoiceServices, "selected" | "lastError" | "needsConsent">): string | null {
  if (state.needsConsent) return consentNeededText(state.selected);
  return cloudFailureText(state.lastError, state.selected);
}

/** 設定の画面の「声のサービスですぐ話す」の欄（#591）。サービスごとに入れる項目を分ける。
 *  キーはバックエンドが Windows の資格情報に置き、画面には戻さない */
function setupCloudSettings(available: boolean) {
  const form = document.querySelector<HTMLFormElement>("#voice-cloud-form")!;
  const select = document.querySelector<HTMLSelectElement>("#voice-cloud-service")!;
  const clear = document.querySelector<HTMLButtonElement>("#voice-cloud-clear")!;
  const status = document.querySelector<HTMLElement>("#voice-cloud-status")!;
  const groups = [...form.querySelectorAll<HTMLElement>("[data-service]")];
  const group = (id: string) => groups.find((element) => element.dataset.service === id)!;
  const inputs = (id: string) => [...group(id).querySelectorAll<HTMLInputElement>("input[data-field]")];
  let current: VoiceServices | null = null;
  // 知らせがサービスの状態から出したものか（保存の結果は消さない）
  let shownState = false;
  const showStatus = (state: VoiceServices) => {
    const text = serviceStatusText(state);
    if (text) status.textContent = text;
    else if (shownState) status.textContent = "";
    shownState = Boolean(text);
  };
  const showGroup = () => {
    for (const element of groups) element.hidden = element.dataset.service !== select.value;
    const state = current?.services.find((service) => service.id === select.value);
    clear.hidden = select.value === "irodori";
    clear.disabled = !available || !state?.hasKey;
  };
  const show = (state: VoiceServices) => {
    current = state;
    select.value = state.selected;
    for (const service of state.services) {
      for (const input of inputs(service.id)) {
        const name = input.dataset.field!;
        if (name === "key") {
          input.value = "";
          input.placeholder = service.hasKey ? "保存済み（変えるときだけ入れる）" : "";
        } else {
          input.value = service.fields[name] ?? "";
        }
      }
    }
    showGroup();
    showStatus(state);
  };
  for (const element of [select, clear, ...form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")]) {
    element.disabled = !available;
  }
  showGroup();
  if (!available) return;
  select.addEventListener("change", () => {
    showGroup();
    submit(true);
  });
  void invoke<VoiceServices>("voice_service_get").then(show).catch(console.error);
  // 読み上げの途中で失敗した・読めるようになった・同意が変わったとき、バックエンドが知らせる
  void listen<VoiceServices>("voice-cloud", (event) => {
    // 入れかけのキーを消さないように、欄はそのままにして、知らせだけ替える
    current = event.payload;
    showStatus(event.payload);
  });
  const save = async (service: string, key: string | null, fields: Record<string, string>, done: string) => {
    try {
      const state = await invoke<VoiceServices>("voice_service_set", { service, key, fields });
      show(state);
      if (!serviceStatusText(state)) status.textContent = done;
    } catch (error) {
      status.textContent = String(error);
    }
  };
  // 欄を書きかえたら、「保存する」を押さなくても保存する。入れ終わっていないあいだは黙って待つ
  const submit = (quiet: boolean) => {
    const service = select.value as ServiceId;
    const name = SERVICE_NAMES[service];
    const ask = (text: string) => {
      if (!quiet) status.textContent = text;
    };
    if (service === "irodori") {
      void save(service, null, {}, "保存しました。この PC の声で話します。");
      return;
    }
    const fields: Record<string, string> = {};
    let key: string | null = null;
    for (const input of inputs(service)) {
      if (input.dataset.field === "key") key = input.value.trim() || null;
      else fields[input.dataset.field!] = input.value.trim();
    }
    const saved = current?.services.find((state) => state.id === service)?.hasKey;
    if (!key && !saved) {
      ask("API キーを入れてください。");
      return;
    }
    if (service !== "elevenlabs" && !fields.voice) {
      ask("声の名前を入れてください。");
      return;
    }
    if (service === "azure" && !fields.region) {
      ask("リージョンを入れてください。");
      return;
    }
    void save(service, key, fields, `保存しました。次の返事から ${name} で話します。`);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(false);
  });
  for (const input of form.querySelectorAll<HTMLInputElement>("input[data-field]")) input.addEventListener("change", () => submit(true));
  clear.addEventListener("click", () => {
    const service = select.value as ServiceId;
    void save(service, "", {}, `${SERVICE_NAMES[service]} のキーを消しました。この PC の声で話します。`);
  });
}

type HearSettings = { always: boolean; copilot: CopilotState; key: string; label: string; fallback: string };

/** 押したキーを、ショートカットキーの書き方（例：Ctrl+Shift+M）にする。Ctrl・Alt・Shift・Win だけなら null */
export function shortcutText(event: Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "code">): string | null {
  if (/^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(event.code)) return null;
  const key = event.code.replace(/^Key/, "").replace(/^Digit/, "");
  const mods = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Super"].filter(Boolean);
  return [...mods, key].join("+");
}

/** 設定の画面の「声で話しかける」の欄（#624）：待ち受けのオン・オフと、話しかけるキー */
function setupHearSettings() {
  const always = document.querySelector<HTMLInputElement>("#hear-always")!;
  const label = document.querySelector<HTMLElement>("#hear-key-label")!;
  const note = document.querySelector<HTMLElement>("#hear-key-note")!;
  const change = document.querySelector<HTMLButtonElement>("#hear-key-change")!;
  const copilot = document.querySelector<HTMLButtonElement>("#hear-key-copilot")!;
  const replace = document.querySelector<HTMLInputElement>("#hear-copilot")!;
  const replaceNote = document.querySelector<HTMLElement>("#hear-copilot-note")!;
  const firstNote = note.textContent ?? "";
  const firstReplaceNote = replaceNote.textContent ?? "";
  if (!isTauri()) {
    for (const element of [always, change, copilot, replace]) element.disabled = true;
    return;
  }
  const showCopilot = (state: CopilotState) => {
    replace.checked = state.replace;
    replace.disabled = !state.available;
    replaceNote.textContent = state.available ? firstReplaceNote + copilotSeenNote(state) : "Copilot キーの置き換えは Windows だけで使えます。";
  };
  const show = (state: HearSettings) => {
    always.checked = state.always;
    label.textContent = state.label;
    copilot.hidden = state.key === "Copilot";
    showCopilot(state.copilot);
    const noKey = state.key === "Copilot" && !state.copilot.replace;
    note.textContent = noKey
      ? `Copilot キーを置き換えていないので、いまは話しかけるキーがありません。上でオンにするか、「キーを変える」で ${state.fallback} などにしてください。`
      : firstNote + (state.key === "Copilot" ? `Copilot キーがない PC では「キーを変える」で ${state.fallback} などにしてください。` : "");
  };
  replace.addEventListener("change", () => {
    void invoke<HearSettings>("hear_copilot_set", { on: replace.checked }).then(show).catch((error) => {
      replace.checked = !replace.checked;
      replaceNote.textContent = String(error);
    });
  });
  // 初回のセットアップで選んだとき・この PC で Copilot キーが押されたと分かったとき
  void listen<{ copilot: CopilotState }>("consent", () => void invoke<HearSettings>("hear_settings").then(show));
  void invoke<HearSettings>("hear_settings").then(show).catch(console.error);
  // 待ち受けを始められなかった（モデルのダウンロードやマイクの失敗）とき、バックエンドがオフに戻して知らせる
  void listen<HearSettings>("hear-settings", (event) => {
    show(event.payload);
    note.textContent = "待ち受けを始められなかったので、オフに戻しました（ネットとマイクを確かめて、もう一度オンにしてください）。";
  });
  always.addEventListener("change", () => {
    void invoke<HearSettings>("hear_always_set", { on: always.checked }).then(show).catch((error) => {
      always.checked = !always.checked;
      note.textContent = String(error);
    });
  });
  const setKey = (key: string) => invoke<HearSettings>("hear_key_set", { key }).then(show).catch((error) => (note.textContent = String(error)));
  copilot.addEventListener("click", () => void setKey("Copilot"));
  change.addEventListener("click", () => {
    note.textContent = "使いたいキーを、Ctrl や Alt と一緒に押してください（Esc でやめる）。";
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      if (event.code === "Escape") {
        window.removeEventListener("keydown", capture, true);
        void invoke<HearSettings>("hear_settings").then(show);
        return;
      }
      const text = shortcutText(event);
      if (!text) return;
      window.removeEventListener("keydown", capture, true);
      void setKey(text);
    };
    window.addEventListener("keydown", capture, true);
  });
}
