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
const { PlayClock, readPlayLevel } = await vite.ssrLoadModule("/src/play.ts");

const count = (level, ready, idle, seconds) => {
  const clock = new PlayClock(() => 0);
  let n = 0;
  for (let i = 0; i < seconds; i++) if (clock.tick(1, level, ready, idle)) n++;
  return n;
};

test("選ばれるまでは、アプリを開かない", () => {
  assert.equal(readPlayLevel(null), "off");
  assert.equal(readPlayLevel("high"), "off");
  assert.equal(count("off", true, 9999, 10000), 0);
});
test("何かしているあいだ・待っていないあいだは始めず、続けて開かない", () => {
  assert.equal(count("mid", false, 9999, 5000), 0);
  assert.equal(count("mid", true, 10, 5000), 0);
  assert.equal(count("mid", true, 9999, 2000), 2);
});
