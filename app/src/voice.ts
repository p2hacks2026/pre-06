// NEMU. の声（#343）。読み上げるのはバックエンド（src-tauri/src/voice.rs）。ここは、頼むところと設定の欄。docs/voice.md
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Emotion } from "./messages";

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
  if (!available) document.querySelector("#voice-note")!.textContent = "この PC には、声を作るための Irodori-TTS が入っていません（入れ方は docs/voice.md）。";
}

type CloudVoice = { hasKey: boolean; voice: string; nelka: string };

/** 設定の画面の「ElevenLabs ですぐ話す」の欄（#591）。キーはバックエンドが Windows の資格情報に置き、画面には戻さない */
function setupCloudSettings(available: boolean) {
  const form = document.querySelector<HTMLFormElement>("#voice-cloud-form")!;
  const key = document.querySelector<HTMLInputElement>("#voice-cloud-key")!;
  const voice = document.querySelector<HTMLInputElement>("#voice-cloud-voice")!;
  const nelka = document.querySelector<HTMLInputElement>("#voice-cloud-nelka")!;
  const clear = document.querySelector<HTMLButtonElement>("#voice-cloud-clear")!;
  const status = document.querySelector<HTMLElement>("#voice-cloud-status")!;
  const show = (state: CloudVoice) => {
    key.value = "";
    key.placeholder = state.hasKey ? "保存済み（変えるときだけ入れる）" : "";
    voice.value = state.voice;
    nelka.value = state.nelka;
    clear.disabled = !state.hasKey;
  };
  for (const element of [key, voice, nelka, clear, form.querySelector("button[type=submit]")!] as HTMLInputElement[]) {
    element.disabled = !available;
  }
  if (!available) return;
  void invoke<CloudVoice>("voice_cloud_get").then(show).catch(console.error);
  const save = async (newKey: string | null, newVoice: string, newNelka: string, done: string) => {
    try {
      show(await invoke<CloudVoice>("voice_cloud_set", { key: newKey, voice: newVoice, nelka: newNelka }));
      status.textContent = done;
    } catch (error) {
      status.textContent = String(error);
    }
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = key.value.trim();
    if (!typed && !key.placeholder) {
      status.textContent = "API キーを入れてください。";
      return;
    }
    if (!voice.value.trim()) {
      status.textContent = "声の ID を入れてください。";
      return;
    }
    void save(typed || null, voice.value, nelka.value, "保存しました。次の返事から ElevenLabs で話します。");
  });
  clear.addEventListener("click", () => void save("", "", "", "キーを消しました。この PC の声で話します。"));
}
