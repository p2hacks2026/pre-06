// Cropped re-recording around NEMU. Usage: node crop.mjs [ids]
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve("crop");
mkdirSync(OUT, { recursive: true });
const FFMPEG = process.env.FFMPEG;
const SW = 1920, SH = 1080;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.argv[2] ? new Set(process.argv[2].split(",")) : null;
const even = (n) => Math.round(n / 2) * 2;

function record(id, secs, box) {
  let { x, y, w, h } = box;
  x = Math.max(0, Math.min(SW - w, x)); y = Math.max(0, Math.min(SH - h, y));
  w = Math.min(w, SW); h = Math.min(h, SH);
  const args = ["-y", "-loglevel", "error", "-f", "gdigrab", "-framerate", "30", "-draw_mouse", "1",
    "-offset_x", String(even(x)), "-offset_y", String(even(y)), "-video_size", `${even(w)}x${even(h)}`,
    "-t", String(secs), "-i", "desktop", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    path.join(OUT, `${id}.mp4`)];
  const p = spawn(FFMPEG, args, { stdio: ["ignore", "inherit", "inherit"] });
  return new Promise((res) => p.on("exit", res));
}
function mouse(args) {
  const p = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("mouse.ps1"), ...args.map(String)], { stdio: "inherit" });
  return new Promise((res) => p.on("exit", res));
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const send = (cmd) => page.evaluate((c) => window.nemu.send(c), cmd);
// NEMU feet/centre in physical screen px
const where = () => page.evaluate(() => {
  const r = document.querySelector("#stage").getBoundingClientRect(), d = devicePixelRatio;
  return { cx: (screenX + r.left + r.width / 2) * d, bottom: (screenY + r.bottom) * d, top: (screenY + r.top) * d, h: r.height * d };
});
const home = async () => { await send({ type: "moveTo", x: 800, y: 2000 }); await sleep(4000); };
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
  return { frames: d.length, p50Ms: r(p(0.5)), p99Ms: r(p(0.99)), maxMs: r(sorted.at(-1) ?? 0), over33: d.filter((x) => x > 33).length };
});

const std = (n) => ({ x: n.cx - 350, y: n.bottom - 800, w: 700, h: 800 });
const steps = [
  { id: "tap", secs: 8, box: std, run: () => send({ type: "tap" }) },
  { id: "idle-phone", secs: 14, box: std, run: () => send({ type: "idle", act: "phone" }) },
  { id: "exit", secs: 8, box: (n) => ({ x: n.cx - 600, y: n.bottom - 800, w: 1200, h: 800 }), run: () => send({ type: "sample", motion: "exit" }) },
  { id: "enter", secs: 8, box: (n) => ({ x: n.cx - 600, y: n.bottom - 800, w: 1200, h: 800 }), run: () => send({ type: "sample", motion: "enter" }) },
  { id: "pat", secs: 8, box: std, run: async (n) => {
    // head ≈ 18% down from the visible top of the body; body height ≈ 0.6 of stage
    const headY = Math.round(n.bottom - n.h * 0.62);
    await mouse(["-mode", "wiggle", "-cx", Math.round(n.cx), "-cy", headY, "-r", 60, "-secs", 5]);
  } },
  { id: "become", secs: 9, box: (n) => ({ x: n.cx - 550, y: n.bottom - 1080, w: 1100, h: 1080 }), run: async (n) => {
    await send({ type: "followCursor", mode: "become" });
    await mouse(["-mode", "circle", "-cx", Math.round(n.cx), "-cy", Math.round(n.bottom - 450), "-r", 220, "-secs", 6]);
    await send({ type: "followCursor", mode: "off" });
  } },
  { id: "drag", secs: 8, box: (n) => ({ x: n.cx - 700, y: n.bottom - 1080, w: 1050, h: 1080 }), run: async (n) => {
    await mouse(["-mode", "drag", "-cx", Math.round(n.cx), "-cy", Math.round(n.bottom - n.h * 0.35), "-dx", -300, "-dy", -300, "-secs", 2]);
  } },
  { id: "ctrldrag", secs: 8, box: (n) => ({ x: n.cx - 450, y: n.bottom - 800, w: 900, h: 800 }), run: async (n) => {
    await mouse(["-mode", "drag", "-mod", "ctrl", "-cx", Math.round(n.cx), "-cy", Math.round(n.bottom - n.h * 0.35), "-dx", 250, "-secs", 4]);
  } },
];

const summary = {};
for (const s of steps) {
  if (only && !only.has(s.id)) continue;
  await home();
  const n = await where();
  const box = s.box(n);
  console.log("==>", s.id, JSON.stringify(n), JSON.stringify(box));
  await rafStart();
  const rec = record(s.id, s.secs, box);
  await sleep(300);
  const errors = [];
  try { await s.run(n); } catch (e) { errors.push(String(e)); }
  const code = await rec;
  const stats = await rafStop();
  const after = await where();
  const res = { id: s.id, ffmpegExit: code, box, nemuBefore: n, nemuAfter: after, ...stats, errors };
  writeFileSync(path.join(OUT, `${s.id}.json`), JSON.stringify(res, null, 2));
  summary[s.id] = res;
  console.log(JSON.stringify(res));
  await sleep(2000);
}
writeFileSync(path.join(OUT, "_summary.json"), JSON.stringify(summary, null, 2));
await home();
process.exit(0);
