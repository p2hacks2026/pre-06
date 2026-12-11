import * as THREE from "three";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { JUMP_AIR, JUMP_CROUCH, JUMP_HEIGHT, JUMP_LAND } from "./actor/timing";
import type { Motion } from "./character";
import { loadVrmCharacter } from "./characters/vrm";
import "./fonts";
import { setupTheme } from "./theme";

setupTheme();

const controls = document.querySelector<HTMLElement>("#controls")!;
const capture = document.querySelector<HTMLDivElement>("#capture")!;
const canvas = capture.querySelector<HTMLCanvasElement>("canvas")!;
const attention = document.querySelector<HTMLSpanElement>("#attention")!;
const play = document.querySelector<HTMLButtonElement>("#play")!;
const motion = document.querySelector<HTMLSelectElement>("#motion")!;
const background = document.querySelector<HTMLSelectElement>("#background")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;

const { lerp, smoothstep } = THREE.MathUtils;
const ALERT = 0.55;
const PEEK = 1.18;
const CROUCH = 2.30;
const TAKEOFF = CROUCH + JUMP_CROUCH;
const LAND = TAKEOFF + JUMP_AIR;
const WAVE = LAND + JUMP_LAND;
const FINISH = WAVE + 1.7;
const STEP = 1 / 60;

async function setupPresentation() {
  const { body, vrm } = await loadVrmCharacter(import.meta.env.BASE_URL + "models/nemu.vrm", () => 0.5);
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 50);
  camera.position.z = 10;
  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const light = new THREE.DirectionalLight(0xffffff, 1.6);
  light.position.set(1, 2, 2);
  const root = new THREE.Group();
  root.add(body.object);
  scene.add(light, root);

  let frame = 0;
  let start: number | undefined;
  let t = 0;
  let active = false;
  let changingFullscreen = false;
  const nativeWindow = isTauri() ? getCurrentWindow() : null;
  const pose: Motion = {
    dt: STEP, time: 0, stride: 0, moved: 0, restTurn: null,
    lift: 0, hop: 0, floating: 0, floatLift: 0, held: 0, crouch: 0,
    jump: null, climb: null, fly: null, press: null, leap: null, low: null,
    tap: null, poke: null, typing: null, pocket: null, scroll: null, cue: null,
    look: null, emotion: "neutral", idle: null, pat: null, headBump: null,
    groove: null, sit: null, think: null, rest: 0, spin: 0,
  };

  function drawRightEntrance(seconds: number) {
    const right = camera.right;
    const floor = camera.top * 0.12;
    const peek = smoothstep(seconds, PEEK, PEEK + 0.38) * (1 - smoothstep(seconds, CROUCH - 0.2, TAKEOFF));
    const peekIn = smoothstep(seconds, PEEK, PEEK + 0.38);
    const air = THREE.MathUtils.clamp((seconds - TAKEOFF) / JUMP_AIR, 0, 1);
    const waveTime = seconds - WAVE;
    const wave = smoothstep(waveTime, 0, 0.22) * (1 - smoothstep(waveTime, 1.24, 1.65));
    let jump: Motion["jump"] = null;
    if (seconds >= CROUCH && seconds < TAKEOFF) {
      jump = { phase: "crouch", k: (seconds - CROUCH) / JUMP_CROUCH };
    } else if (seconds >= TAKEOFF && seconds < LAND) {
      jump = { phase: "air", k: air };
    } else if (seconds >= LAND && seconds < WAVE) {
      jump = { phase: "land", k: (seconds - LAND) / JUMP_LAND };
    }
    const lift = 4 * JUMP_HEIGHT * air * (1 - air);
    const takeoffX = lerp(right + body.width, right + 0.16, peekIn);
    const landX = right - Math.min(right * 0.42, 2.0);
    root.visible = seconds >= PEEK;
    const lastX = root.position.x;
    const lastY = root.position.y;
    root.position.set(lerp(takeoffX, landX, smoothstep(air, 0, 1)), floor, 0);
    body.setFacing(-0.55 * Math.sin(Math.PI * air));
    pose.time = seconds;
    pose.jump = jump;
    pose.lift = lift;
    pose.emotion = seconds >= WAVE ? "happy" : "neutral";
    pose.presentation = { peek, wave, swing: Math.sin(waveTime * 2.7 * 2 * Math.PI) };
    root.updateMatrixWorld(true);
    body.pose(pose);
    const offsetY = lift + body.rise - body.drop;
    root.position.y += offsetY;
    body.settle(pose, root.position.x - lastX, root.position.y - lastY, offsetY);

    attention.hidden = seconds < ALERT || seconds >= CROUCH;
    attention.style.opacity = String(1 - smoothstep(seconds, CROUCH - 0.22, CROUCH));
    attention.style.scale = String(lerp(0.65, 1, smoothstep(seconds, ALERT, ALERT + 0.18)));
    attention.style.left = `${(1 - 0.32 / right) * 100}%`;
    attention.style.top = `${(1 - (floor + body.height + 0.20) / camera.top) * 100}%`;
  }

  const scenes = new Map([["right-entrance", drawRightEntrance]]);
  let draw = drawRightEntrance;

  function resize() {
    if (!active) return;
    const { clientWidth: width, clientHeight: height } = capture;
    if (!width || !height) return;
    camera.top = Math.max(2.75, 2.1 * height / width);
    camera.right = camera.top * width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    attention.style.fontSize = `${0.16 * height / camera.top}px`;
    // 描画の再開前には再生の初期位置を保つ。
    draw(t);
    renderer.render(scene, camera);
  }

  function tick(now: number) {
    start ??= now;
    const elapsed = Math.min(FINISH, (now - start) / 1000);
    // 同じ尺とポーズで撮り直せるよう、描画の速さが変わっても同じ間隔でポーズを進める。
    while (t + STEP <= elapsed) {
      t += STEP;
      draw(t);
    }
    renderer.render(scene, camera);
    if (elapsed < FINISH) frame = requestAnimationFrame(tick);
  }

  function replay() {
    cancelAnimationFrame(frame);
    t = 0;
    start = undefined;
    body.resetMotion();
    resize();
    vrm.springBoneManager?.reset();
    frame = requestAnimationFrame(tick);
  }

  function closeCapture() {
    cancelAnimationFrame(frame);
    active = false;
    capture.hidden = true;
    controls.hidden = false;
    play.disabled = false;
    play.focus();
  }

  play.onclick = async () => {
    if (active || changingFullscreen) return;
    changingFullscreen = true;
    play.disabled = true;
    status.textContent = "";
    capture.dataset.background = background.value;
    draw = scenes.get(motion.value) ?? drawRightEntrance;
    capture.hidden = false;
    try {
      if (nativeWindow) await nativeWindow.setFullscreen(true);
      else await capture.requestFullscreen();
      active = true;
      controls.hidden = true;
      replay();
    } catch (error) {
      closeCapture();
      status.textContent = "全画面表示を開始できませんでした。";
      console.error(error);
    } finally {
      changingFullscreen = false;
    }
  };

  document.addEventListener("fullscreenchange", () => {
    if (!nativeWindow && active && document.fullscreenElement !== capture) closeCapture();
  });
  window.addEventListener("resize", resize);
  window.addEventListener("keydown", (event) => {
    if (!active || changingFullscreen || event.repeat) return;
    if (event.code === "Space") {
      event.preventDefault();
      replay();
    } else if (event.key === "Escape" && nativeWindow) {
      event.preventDefault();
      changingFullscreen = true;
      void nativeWindow.setFullscreen(false).then(closeCapture, console.error).finally(() => {
        changingFullscreen = false;
      });
    }
  });
  status.textContent = "";
  play.disabled = false;
}

void setupPresentation().catch((error) => {
  status.textContent = "NEMU. のモデルを表示できませんでした。";
  console.error(error);
});
