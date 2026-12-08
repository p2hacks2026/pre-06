import { invoke } from "@tauri-apps/api/core";
import { Actor } from "./actor";
import { connectBackend } from "./backend";
import { StateMark } from "./agent-state";
import { Bubble, Notice, Typed } from "./bubble";
import type { CharacterBody, CharacterDef } from "./character";
import { CHARACTERS, DEFAULT_CHARACTER, findCharacter, GENERIC_FAREWELL_LINES, GENERIC_SAMPLE_LINES } from "./characters";
import { createPlaceholderBody } from "./characters/placeholder";
import { loadVrmBody } from "./characters/vrm";
import { ClickThrough } from "./click-through";
import { CueView } from "./cue-view";
import { shuffleTopics } from "./cue-topics";
import type { BodyCommand } from "./messages";
import { setupMotionDemo } from "./motion-demo";
import { Panel } from "./panel";
import { Shadow } from "./shadow";
import { PX_PER_METER, Stage } from "./stage";

declare global {
  interface Window {
    /** 開発者ツールのコンソールから、体に指示を送って試す。例：nemu.send({ type: "say", text: "やあ" }) */
    nemu: { send(command: BodyCommand): void; previewCue?(raised?: boolean): void };
  }
}

const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
const viewport = document.querySelector<HTMLDivElement>("#stage-viewport")!;
const statusEl = document.querySelector<HTMLDivElement>("#status")!;

const backend = await connectBackend();
document.body.classList.toggle("in-browser", backend.name === "browser");

const stage = new Stage(canvas);
// キャラを読むまでは仮の体
const nemu = new Actor(stage, createPlaceholderBody());
const shadow = new Shadow(stage);
const bubbleElement = document.querySelector<HTMLDivElement>("#bubble")!;
const bubble = new Bubble(bubbleElement);
const stateMark = new StateMark(document.querySelector<HTMLDivElement>("#agent-state")!, () => {
  nemu.setState("idle");
  if (!bubble.shown) nemu.setEmotion("neutral");
});
const notice = new Notice(document.querySelector<HTMLDivElement>("#notice")!);
const keyboard = new Typed(document.querySelector<HTMLDivElement>("#typed")!);
const panel = new Panel(document.querySelector<HTMLDivElement>("#panel")!);
const clickThrough = new ClickThrough(stage, nemu, backend);
const cue = new CueView(document.querySelector<HTMLButtonElement>("#cue-mark")!, document.querySelector<HTMLButtonElement>("#cue-card")!);
if (backend.name === "tauri") await cue.connect().catch(console.error);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let opening: Animation | undefined;
let quitting = false;

async function fadeOut() {
  cue.stop();
  await canvas.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: reducedMotion.matches ? 0 : 300,
    easing: "ease-in",
    fill: "forwards",
  }).finished;
  await backend.send({ type: "quitFinished" });
}

// ---- 舞台：床の高さをバックエンドに聞く ----
async function syncStage() {
  stage.setFloor((await backend.stageInfo()).floorY);
  viewport.style.setProperty("--floor-inset", `${stage.height - stage.floorY}px`);
}
window.addEventListener("resize", () => void syncStage());
await syncStage();

// ---- 押した場所に出る波紋（ani_クリック など）。クリックは通すので、操作のじゃまはしない ----
function ripple(x: number, y: number) {
  const el = document.createElement("div");
  el.className = "ripple";
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.append(el);
  el.addEventListener("animationend", () => el.remove());
}

// ---- キャラを替える（characters/index.ts の一覧から選ぶ）。選んだキャラは、次に起動したときも出る ----
const CHARACTER_KEY = "nemu.character";
const FAREWELL_KEY = "nemu.lastFarewell";
let characterLoads = 0;
let activeCharacter: CharacterDef | undefined;
let lastSample: string | undefined;

function applyCharacter(load: number, body: CharacterBody, character?: CharacterDef) {
  // 読んでいるあいだに、別のキャラが選ばれた
  if (load !== characterLoads) {
    body.dispose();
    return false;
  }
  nemu.setBody(body);
  activeCharacter = character;
  lastSample = undefined;
  return true;
}

async function useCharacter(id: string) {
  const def = findCharacter(id) ?? findCharacter(DEFAULT_CHARACTER)!;
  const load = ++characterLoads;
  const body = await def.create();
  if (applyCharacter(load, body, def)) {
    localStorage.setItem(CHARACTER_KEY, def.id);
  }
}

function chooseLine(lines: readonly [string, ...string[]], previous: string | null | undefined) {
  const choices = lines.length > 1 ? lines.filter((line) => line !== previous) : lines;
  return choices[Math.floor(Math.random() * choices.length)];
}

// ---- 影をつける・消す。選んだものは、次に起動したときも同じ（はじめはつける） ----
const SHADOW_KEY = "nemu.shadow";
function useShadow(on: boolean) {
  shadow.enabled = on;
  localStorage.setItem(SHADOW_KEY, on ? "on" : "off");
  void backend.send({ type: "shadow", on });
}

// ---- バックエンドからの指示 ----
function handle(command: BodyCommand) {
  if (quitting) return;
  // 指示が来たら、待機の動きはすぐやめる（影を変える・待機を見るは、動きの指示ではないので除く）
  if (command.type !== "setShadow" && command.type !== "idle") nemu.wake();
  const id = "id" in command ? command.id : undefined;
  const done = (interrupted: boolean) => {
    if (id != null) void backend.send({ type: "done", id, interrupted });
  };
  switch (command.type) {
    case "walkTo":
      nemu.walkTo(command.x, done);
      break;
    case "moveTo":
      nemu.moveTo(command.x, command.y, done);
      break;
    case "jump":
      nemu.jump(done);
      break;
    case "crouch":
      nemu.crouch(command.seconds, done);
      break;
    case "tap":
      nemu.tap(
        command.x,
        command.y,
        () => {
          // 場所の指定がなければ（体の前を押すだけのとき）、指先に出す
          const at =
            command.x !== undefined && command.y !== undefined ? { x: command.x, y: command.y } : nemu.fingertip;
          if (at) ripple(at.x, at.y);
          if (command.id != null) void backend.send({ type: "touched", id: command.id });
        },
        done,
      );
      break;
    case "typeText":
      nemu.typeText(
        command.text,
        command.x,
        (typed) => keyboard.show(typed),
        (interrupted) => {
          keyboard.hide();
          done(interrupted);
        },
      );
      break;
    case "panel":
      nemu.panel(command.on, () => {
        const tip = nemu.fingertip;
        if (tip) panel.poke(tip.x, tip.y, nemu.x, nemu.handY);
      });
      break;
    case "followCursor":
      nemu.setFollow(command.mode === "off" ? null : command.mode);
      break;
    case "scroll":
      nemu.scroll(command.direction !== "up", command.seconds, done);
      break;
    case "pressAt": {
      const touched = () => {
        ripple(command.x, command.y);
        if (command.id != null) void backend.send({ type: "touched", id: command.id });
      };
      if (command.adaptive) nemu.pressForAction(command.x, command.y, touched, done, command.id);
      else nemu.pressAt(command.x, command.y, touched, done, command.style, command.id);
      break;
    }
    case "pressSample": {
      const at = nemu.samplePress(command.style);
      nemu.pressAt(at.x, at.y, () => ripple(at.x, at.y), done, command.style);
      break;
    }
    case "pressLowSample": {
      const press = () => {
        const at = nemu.sampleLow(command.how);
        // 押すふりだけなので、手が届いたら、すぐ戻してよいと伝える（クリックを送るバックエンドの代わり）
        nemu.pressAt(
          at.x,
          at.y,
          () => {
            ripple(at.x, at.y);
            nemu.release();
          },
          done,
        );
      };
      const start = nemu.sampleLowStart(command.how);
      if (start) nemu.moveTo(start.x, start.y, (interrupted) => (interrupted ? done(true) : press()));
      else press();
      break;
    }
    case "release":
      nemu.release(command.id);
      break;
    case "say":
      // 前のセリフの終わりの処理（表情を戻す）が先に走るので、表情は show のあとで変える
      bubble.show(command.text, (interrupted) => {
        if (!interrupted) {
          nemu.setEmotion("neutral");
          nemu.talking = false;
        }
        done(interrupted);
      });
      nemu.setEmotion(command.emotion ?? "neutral");
      nemu.talking = true;
      break;
    case "status":
      stateMark.set(command.state, command.text);
      nemu.setState(command.state);
      // できた・困ったは、吹き出しが出ていなければ表情でも見せる（吹き出しはセリフの表情を優先）
      if (!bubble.shown && (command.state === "done" || command.state === "trouble")) {
        nemu.setEmotion(command.state === "done" ? "happy" : "sad");
      }
      break;
    case "notice":
      // 気づいてほしいので、出すときに小さく跳ねる
      if (command.on && !notice.shown) nemu.hop();
      notice.toggle(command.on);
      break;
    case "saySample": {
      lastSample = chooseLine(activeCharacter?.sampleLines ?? GENERIC_SAMPLE_LINES, lastSample);
      handle({ type: "say", text: lastSample });
      break;
    }
    case "setCharacter":
      useCharacter(command.character).catch(console.error);
      break;
    case "setShadow":
      useShadow(command.on);
      break;
    case "idle":
      nemu.playIdle(command.act);
      break;
    case "quit": {
      // 起動直後に来た指示は、準備完了を知らせたあとにバックエンドからもう一度受け取る。
      if (!opening) break;
      quitting = true;
      opening.finish();
      if (nemu.holding) nemu.letGo();
      if (nemu.spinning) nemu.endSpin();
      nemu.setFollow(null);
      stateMark.set("idle");
      nemu.setState("idle");
      notice.toggle(false);
      const line = chooseLine(activeCharacter?.farewellLines ?? GENERIC_FAREWELL_LINES, localStorage.getItem(FAREWELL_KEY));
      localStorage.setItem(FAREWELL_KEY, line);
      nemu.setEmotion("relaxed");
      bubble.show(line, () => void fadeOut().catch(console.error));
      break;
    }
    default:
      command satisfies never;
  }
}
await backend.onCommand(handle);
window.nemu = { send: handle };
if (import.meta.env.DEV) window.nemu.previewCue = (raised = false) => cue.preview(shuffleTopics(), raised);
setupMotionDemo(
  document.querySelector<HTMLDivElement>("#motion-demo")!,
  handle,
  () => nemu.x,
  () => shadow.enabled,
  stage,
  CHARACTERS,
);

// ---- NEMU. をクリック・ドラッグ ----
// 押して動かさずに離したらクリック、動かしたらドラッグ（離した場所に置く）。
// Ctrl を押しながらドラッグすると、3D のソフトでモデルを回すように左右に回す（#170）。Ctrl＋クリックで正面に戻す
canvas.addEventListener("pointerdown", (e) => {
  if (quitting || e.button !== 0 || !clickThrough.hit) return;
  canvas.setPointerCapture(e.pointerId);
  if (e.ctrlKey) nemu.startSpin(e.clientX);
  else nemu.grab(e.clientX, e.clientY);
});
canvas.addEventListener("pointermove", (e) => {
  if (nemu.spinning) nemu.spinTo(e.clientX);
  else if (nemu.holding) nemu.dragTo(e.clientX, e.clientY);
});
const release = (event: PointerEvent) => {
  if (nemu.spinning) {
    nemu.endSpin();
    return;
  }
  if (!nemu.holding) return;
  if (!nemu.letGo()) {
    if (event.type === "pointerup" && (!notice.shown || bubble.shown) && cue.request()) return;
    nemu.hop();
    void backend.send({ type: "clicked" });
  }
};
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);

// ---- ほかのアプリで何かをドラッグしているか（近づいたら NEMU. がよける） ----
// NEMU. の外でボタンを押して、押したまま少し動かしたらドラッグ中とみなす。
// 押しただけ（クリック）や、NEMU. をつかんでいるときは、ドラッグ中にしない
const OUTSIDE_DRAG_START = 8; // CSS ピクセル
let pressFrom: { x: number; y: number } | null = null;
let pressOnNemu = false;
function watchOutsideDrag(x: number, y: number, button: boolean) {
  if (!button) {
    pressFrom = null;
    nemu.setOutsideDrag(false);
    return;
  }
  if (!pressFrom) {
    pressFrom = { x, y };
    pressOnNemu = clickThrough.hit || nemu.holding || nemu.spinning;
  }
  if (pressOnNemu || nemu.holding || nemu.spinning) return;
  if (Math.hypot(x - pressFrom.x, y - pressFrom.y) >= OUTSIDE_DRAG_START) nemu.setOutsideDrag(true);
}

if (backend.name === "tauri") {
  canvas.addEventListener("contextmenu", (e) => {
    if (import.meta.env.DEV && e.shiftKey) return;
    if (quitting || !clickThrough.hit || !nemu.isNear(e.clientX, e.clientY)) return;
    e.preventDefault();
    void invoke("open_settings").catch(console.error);
  });
}
if (!import.meta.env.DEV) {
  window.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ---- VRM ファイルを NEMU. の上にドラッグ＆ドロップすると差し替える（人型のキャラとして動く） ----
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  const load = ++characterLoads;
  loadVrmBody(file)
    .then((body) => applyCharacter(load, body))
    .catch(console.error);
});

// ---- 確かめるときの表示（npm run app・npm run dev のときだけ） ----
let frames = 0;
let fps = 0;
let fpsSince = performance.now();
function renderStatus(now: number) {
  frames++;
  if (now - fpsSince >= 1000) {
    fps = Math.round((frames * 1000) / (now - fpsSince));
    frames = 0;
    fpsSince = now;
  }
  const text =
    `${backend.name === "tauri" ? "Tauri" : "ブラウザで表示中（クリックを下に通すのは Tauri のときだけ）"}\n` +
    `${clickThrough.hit ? "NEMU. の上：クリックを受け取る" : "NEMU. の外：クリックを下に通す"}\n` +
    `切り替え ${clickThrough.toggles} 回 / 拡大率 ${Math.round(window.devicePixelRatio * 100)}% / ${fps} fps`;
  if (statusEl.textContent !== text) statusEl.textContent = text;
  // NEMU. の左下に置く。左に置く場所がない小さいウィンドウのときは、左上
  const left = nemu.x - PX_PER_METER * 1.2 - 300;
  statusEl.style.left = `${Math.max(8, left)}px`;
  statusEl.style.top = `${left < 8 ? 8 : stage.floorY - 70}px`;
}

// ---- 居眠りの「Zzz」。頭の右上に出す ----
const zzz = document.querySelector<HTMLDivElement>("#zzz")!;
function placeZzz() {
  const idle = nemu.idleMotion;
  const show = idle?.act === "doze" && idle.t > 2.5 && idle.w > 0.5 && !quitting;
  if (zzz.hidden === show) zzz.hidden = !show;
  if (!show) return;
  zzz.style.left = `${nemu.x + 40}px`;
  zzz.style.top = `${nemu.headY - 10}px`;
}

// ---- 毎フレーム ----
let last = performance.now();
function frame(now: number) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const cuePose = cue.pose(now);
  nemu.update(dt, cuePose);
  stage.follow(nemu.x, nemu.topY, nemu.bottomY);
  stage.cut(nemu.footing);
  shadow.update(nemu.x, nemu.groundY, nemu.liftHeight);
  bubble.place(nemu.x, nemu.headY - 12);
  const routineShown = notice.shown && !bubble.shown;
  const cueShown = !cue.mark.hidden;
  const bothShown = routineShown && cueShown;
  notice.place(nemu.x - (bothShown ? 30 : 0), nemu.headY - 12, bubble.shown);
  // ルーティンとカンペの「！」を離し、状態の印はその右に置く。
  const stateOffset = bothShown ? 82 : routineShown || cueShown ? 52 : 0;
  stateMark.place(nemu.x + stateOffset, nemu.headY - 12, bubble.shown, clickThrough.hit);
  keyboard.place(nemu.x, nemu.handY);
  placeZzz();
  panel.place(nemu.x, nemu.headY, nemu.handY, nemu.panelAmount);
  const cueHeadY = bubble.shown ? Math.min(nemu.headY, bubbleElement.getBoundingClientRect().top + 6) : nemu.headY;
  cue.place(nemu.x + (bothShown ? 30 : 0), cueHeadY, nemu.cueBounds, cuePose);
  stage.render();
  // 登場中はキャンバスの表示位置と当たり判定の座標がずれるので、クリックを下に通す。
  clickThrough.update(!quitting && opening?.playState === "finished", cue.mark, cue.card);
  if (import.meta.env.DEV) renderStatus(now);
  requestAnimationFrame(frame);
}

await useCharacter(localStorage.getItem(CHARACTER_KEY) ?? DEFAULT_CHARACTER);
useShadow(localStorage.getItem(SHADOW_KEY) !== "off");
await clickThrough.start();
await backend.onCursor((x, y, inside, button) => {
  nemu.setCursor(inside ? { x, y } : null);
  if (!quitting && backend.name === "tauri") cue.desktopPointer(x, y, inside, button);
  watchOutsideDrag(x, y, button);
});
const rise = Math.max(0, stage.floorY - nemu.topY) + 8;
viewport.classList.add("opening");
opening = canvas.animate(
  [
    { translate: `0 ${rise}px`, easing: "ease-out" },
    { translate: "0 -18px", offset: 0.72, easing: "ease-in" },
    { translate: "0 0" },
  ],
  { duration: reducedMotion.matches ? 0 : 620 },
);
opening.onfinish = () => viewport.classList.remove("opening");
requestAnimationFrame(frame);
await backend.send({ type: "ready" });
