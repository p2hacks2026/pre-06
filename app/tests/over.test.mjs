import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());
const { overState, canOver, OVER_TIME, OVER_REFUSE_TIME, OVER_STAND } = await vite.ssrLoadModule("/src/characters/over-pose.ts");

test("柵の真上を通る足は、いつも柵より高い（前足も後ろ足も）", () => {
  const height = 0.13;
  for (let t = 0; t <= OVER_TIME; t += 0.005) {
    const s = overState({ t, dir: 1, height, refuse: false });
    for (const foot of [s.lead, s.trail]) {
      if (Math.abs(foot.x) < 0.03) assert.ok(foot.up > height, `t=${t.toFixed(2)} up=${foot.up}`);
    }
  }
});

test("片足はいつも床についている（両足同時に浮かない）", () => {
  for (let t = 0; t <= OVER_TIME; t += 0.01) {
    const s = overState({ t, dir: 1, height: 0.13, refuse: false });
    assert.ok(s.lead.up < 1e-6 || s.trail.up < 1e-6, `t=${t.toFixed(2)}`);
  }
});

test("床についている足は滑らない", () => {
  for (const name of ["lead", "trail"]) {
    for (let t = 0.01; t <= OVER_TIME; t += 0.01) {
      const at = (u) => overState({ t: u, dir: 1, height: 0.13, refuse: false })[name];
      const [a, b] = [at(t - 0.01), at(t)];
      if (a.up < 1e-9 && b.up < 1e-9) assert.ok(Math.abs(a.x - b.x) < 1e-6, `${name} t=${t.toFixed(2)}`);
    }
  }
});

test("高すぎる柵は越えず、元の場所にとどまる", () => {
  assert.equal(canOver(0.3, 0.4), false);
  assert.equal(canOver(0.13, 0.4), true);
  for (let t = 0; t <= OVER_REFUSE_TIME; t += 0.05) {
    assert.equal(overState({ t, dir: 1, height: 0.3, refuse: true }).body, -OVER_STAND);
  }
});
