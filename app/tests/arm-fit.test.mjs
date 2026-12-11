import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Vector3 } from "three";
import { createServer } from "vite";

// 実行：app/ で `node --test tests/arm-fit.test.mjs`
// 細い体のキャラ（ネルカ）は、下ろした腕を体へ寄せる（src/characters/arm-fit.ts）。上げた腕・前へ出した腕は変えない
const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, ws: false },
  appType: "custom",
});
after(() => vite.close());

const { fitArms } = await vite.ssrLoadModule("/src/characters/arm-fit.ts");

const FIT = { tuck: 0.2, limit: 1.45 };
/** 右腕を x・z、左腕をその鏡写しにした形 */
function arms(x, z) {
  return { rightUpperArm: new Vector3(x, 0, z), leftUpperArm: new Vector3(x, 0, -z) };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test("下ろした腕（T ポーズから 1.2）は、tuck だけ体へ寄る。左右は鏡写し", () => {
  const pose = arms(0, 1.2);
  fitArms(pose, FIT);
  near(pose.rightUpperArm.z, 1.4);
  near(pose.leftUpperArm.z, -1.4);
});

test("寄せたあとは limit を超えない。もとから limit より下ろしている腕は、そのまま", () => {
  const close = arms(0, 1.35);
  fitArms(close, FIT);
  near(close.rightUpperArm.z, 1.45);
  const past = arms(0, 1.5);
  fitArms(past, FIT);
  near(past.rightUpperArm.z, 1.5);
  near(past.leftUpperArm.z, -1.5);
});

test("上げた腕・横に広げた腕は変えない", () => {
  for (const z of [-0.8, 0, 0.3, 0.55]) {
    const pose = arms(0, z);
    fitArms(pose, FIT);
    near(pose.rightUpperArm.z, z);
    near(pose.leftUpperArm.z, -z);
  }
});

test("前やうしろへ大きく振った腕は変えない。少し振った腕（歩くとき）は寄る", () => {
  const far = arms(-1.3, 1.2);
  fitArms(far, FIT);
  near(far.rightUpperArm.z, 1.2);
  const walk = arms(0.3, 1.2);
  fitArms(walk, FIT);
  near(walk.rightUpperArm.z, 1.4);
});

test("下ろす途中は、なめらかに寄る（下ろすほど大きく寄る）", () => {
  let last = 0;
  for (let z = 0.55; z <= 1.0001; z += 0.05) {
    const pose = arms(0, z);
    fitArms(pose, FIT);
    const moved = pose.rightUpperArm.z - z;
    assert.ok(moved >= last - 1e-9, `z=${z} で寄せる量が減った`);
    assert.ok(moved <= FIT.tuck + 1e-9);
    last = moved;
  }
  near(last, FIT.tuck);
});

test("腕の骨がない形でも止まらない", () => {
  const pose = {};
  fitArms(pose, FIT);
  assert.deepEqual(pose, {});
});
