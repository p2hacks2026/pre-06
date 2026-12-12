import assert from "node:assert/strict";
import { test } from "node:test";
import { createHouseCamera } from "../src/house-camera.ts";

const canvas = { width: 1120, height: 840 };
const house = () => {
  const camera = createHouseCamera(1536, 1024);
  camera.resize(canvas.width, canvas.height);
  return camera;
};

test("左右の部屋や手前の床に寄り、拡大後も別の点に寄れる", () => {
  const camera = house();
  for (const [x, y] of [[370, 320], [970, 280], [640, 720]]) {
    camera.zoom(canvas.width, canvas.height, [x, y]);
    const { scale, offX, offY } = camera.frame(1, canvas, 1);
    assert.equal(scale, 2);
    assert.equal(x * scale + offX, canvas.width / 2);
    assert.equal(y * scale + offY, canvas.height / 2);
  }
});

test("拡大途中で引くと家全体が中央に戻る", () => {
  const camera = house();
  const initial = camera.frame(0, canvas, 1);
  camera.zoom(canvas.width, canvas.height, [370, 320]);
  const midway = camera.frame(0.1, canvas, 1);
  assert.ok(midway.scale > initial.scale && midway.scale < 2);
  camera.zoom(canvas.width, canvas.height, null);
  assert.deepEqual(camera.frame(1, canvas, 1), initial);
});

test("端では余白を増やさず、高 DPI でもリサイズで倍率を変えない", () => {
  const camera = house();
  const large = { width: 1680, height: 1260 };
  camera.zoom(canvas.width, canvas.height, [-10, 1200]);
  assert.deepEqual(camera.frame(1, large, 1.5), { scale: 3, offX: 0, offY: 1260 - 1024 * 3 });
  camera.resize(1120, 2200);
  const tall = camera.frame(0, { width: 1680, height: 3300 }, 1.5);
  assert.equal(tall.scale, 3);
  assert.equal(tall.offY, (3300 - 1024 * 3) / 2);
});
