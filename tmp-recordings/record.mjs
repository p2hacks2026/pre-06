// Usage: node record.mjs [onlyIds,comma,separated]
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve("rec");
mkdirSync(OUT, { recursive: true });
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.argv[2] ? new Set(process.argv[2].split(",")) : null;
const CROP = process.env.CROP; // "w:h:x:y" optional

function startFfmpeg(id, secs) {
  const vf = CROP ? `crop=${CROP}` : "scale=960:-2";
  const args = ["-y", "-loglevel", "error", "-f", "gdigrab", "-framerate", "30", "-draw_mouse", "1",
    "-t", String(secs), "-i", "desktop", "-vf", vf, "-c:v", "libx264", "-preset", "ultrafast",
    "-pix_fmt", "yuv420p", path.join(OUT, `${id}.mp4`)];
  const p = spawn(FFMPEG, args, { stdio: ["ignore", "inherit", "inherit"] });
  return new Promise((res) => p.on("exit", (c) => res(c)));
}
function mouse(args) {
  const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("mouse.ps1"), ...args], { stdio: "inherit" });
  return new Promise((res) => p.on("exit", res));
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((c) => c.pages());
const page = pages.find((p) => /index\.html|localhost:1420\/?$|tauri\.localhost\/?$/.test(p.url())) ?? pages[0];
console.log("pages:", pages.map((p) => p.url()), "-> using", page.url());

const send = (cmd) => page.evaluate((c) => window.nemu.send(c), cmd);
const rafStart = () => page.evaluate(() => {
  const s = (window.__raf = { t: [], on: true });
  const f = (t) => { if (!s.on) return; s.t.push(t); requestAnimationFrame(f); };
  requestAnimationFrame(f);
});
const rafStop = () => page.evaluate(() => {
  const s = window.__raf; s.on = false;
  const d = []; for (let i = 1; i < s.t.length; i++) d.push(s.t[i] - s.t[i - 1]);
  const sorted = [...d].sort((a, b) => a - b);
  const p = (q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
  const r = (x) => Math.round(x * 10) / 10;
  return { frames: d.length, meanMs: r(d.reduce((a, b) => a + b, 0) / (d.length || 1)), p50Ms: r(p(0.5)), p99Ms: r(p(0.99)), maxMs: r(sorted.at(-1) ?? 0), over33: d.filter((x) => x > 33).length, over50: d.filter((x) => x > 50).length };
});

const S = (id, cmd, secs = 8, extra) => ({ id, secs, run: async () => { await send(cmd); if (extra) await extra(); } });
const st = (state) => S(state, { type: "status", state }, 9, async () => { await sleep(6000); await send({ type: "status", state: "idle" }); });
const idle = (act) => S(`idle-${act}`, { type: "idle", act }, act === "doze" || act === "phone" ? 14 : 8);

const steps = [
  S("walk", { type: "walkTo", x: 400, y: 0 }),
  S("walk2", { type: "walkTo", x: 1400, y: 0 }),
  S("jump", { type: "jump" }),
  S("crouch", { type: "crouch" }),
  S("tap", { type: "tap" }),
  S("press", { type: "sample", motion: "press" }),
  S("stretch", { type: "pressSample", style: "stretch" }),
  S("leap", { type: "pressSample", style: "leap" }),
  S("squat", { type: "pressLowSample", how: "squat" }),
  S("prone", { type: "pressLowSample", how: "prone" }),
  S("drop", { type: "pressLowSample", how: "drop" }),
  S("scroll", { type: "scroll", direction: "down" }),
  S("scrollup", { type: "scroll", direction: "up" }),
  S("type", { type: "typeText", text: "明日の天気" }),
  S("hop", { type: "sample", motion: "hop" }),
  S("grab", { type: "sample", motion: "grab" }),
  S("spin", { type: "sample", motion: "spin" }),
  S("pat", { type: "sample", motion: "pat" }),
  S("enter", { type: "sample", motion: "enter" }),
  S("exit", { type: "sample", motion: "exit" }),
  ...["thinking", "working", "waiting", "trouble", "done"].map(st),
  ...["look", "shift", "yawn", "stretch", "neck", "toeTap", "scratch", "phone", "doze", "startle"].map(idle),
  S("become", { type: "followCursor", mode: "become" }, 9, async () => {
    await mouse(["-mode", "circle", "-secs", "6"]);
    await send({ type: "followCursor", mode: "off" });
  }),
  S("move", { type: "moveTo", x: 800, y: 400 }, 10, async () => { await sleep(4000); await send({ type: "moveTo", x: 800, y: 2000 }); }),
];
// real-mouse tests: set NEMU_X/NEMU_Y (screen px of NEMU body) to enable
if (process.env.NEMU_X) {
  const at = ["-cx", process.env.NEMU_X, "-cy", process.env.NEMU_Y];
  steps.push({ id: "drag", secs: 8, run: () => mouse(["-mode", "drag", ...at, "-dx", "-300", "-dy", "-300", "-secs", "2"]) });
  steps.push({ id: "ctrldrag", secs: 8, run: () => mouse(["-mode", "drag", "-mod", "ctrl", ...at, "-dx", "250", "-secs", "4"]) });
}

const summary = {};
for (const s of steps) {
  if (only && !only.has(s.id)) continue;
  console.log("==>", s.id);
  const errors = [];
  const onErr = (e) => errors.push(String(e));
  page.on("pageerror", onErr);
  await rafStart();
  const rec = startFfmpeg(s.id, s.secs);
  await sleep(300);
  try { await s.run(); } catch (e) { errors.push(String(e)); }
  const code = await rec;
  const stats = await rafStop();
  page.off("pageerror", onErr);
  const res = { id: s.id, ffmpegExit: code, ...stats, errors };
  writeFileSync(path.join(OUT, `${s.id}.json`), JSON.stringify(res, null, 2));
  summary[s.id] = res;
  console.log(JSON.stringify(res));
  await sleep(2000);
}
writeFileSync(path.join(OUT, "_summary.json"), JSON.stringify(summary, null, 2));
process.exit(0);
