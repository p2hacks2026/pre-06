import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { cloudFailureText, serviceStatusText, SERVICE_NAMES } = await vite.ssrLoadModule("/src/voice.ts");

const settings = readFileSync(new URL("../settings.html", import.meta.url), "utf8");

/** 設定の画面の、あるサービスの欄にある項目の名前 */
function fieldsOf(service) {
  const group = settings.match(new RegExp(`<div data-service="${service}"[^>]*>([\\s\\S]*?)</div>`))?.[1] ?? "";
  return [...group.matchAll(/data-field="([a-z]+)"/g)].map((match) => match[1]);
}

test("設定の画面は、サービスごとに入れる項目を分ける", () => {
  assert.deepEqual(fieldsOf("irodori"), []);
  assert.deepEqual(fieldsOf("elevenlabs"), ["key", "voice", "nelka"]);
  assert.deepEqual(fieldsOf("openai"), ["key", "model", "voice", "nelka", "instructions"]);
  assert.deepEqual(fieldsOf("google"), ["key", "voice", "nelka"]);
  assert.deepEqual(fieldsOf("azure"), ["key", "region", "voice", "nelka"]);
  for (const service of Object.keys(SERVICE_NAMES)) assert.match(settings, new RegExp(`<option value="${service}">`));
});

test("失敗の知らせに、選んだサービスの名前と、この PC の声で話していることを出す", () => {
  assert.equal(cloudFailureText(null, "openai"), null);
  const text = cloudFailureText({ kind: "credits", reason: "429 insufficient_quota" }, "openai");
  assert.match(text, /^OpenAI で読めなかったので、この PC の声で話しています。/);
  assert.match(text, /OpenAI の使える量を超えました/);
  assert.match(text, /（429 insufficient_quota）/);
  assert.match(cloudFailureText({ kind: "key", reason: "" }, "azure"), /^Azure で読めなかった/);
});

test("同意していないときは、失敗より先に同意のことを出す", () => {
  const failure = { kind: "network", reason: "" };
  assert.match(serviceStatusText({ selected: "google", lastError: failure, needsConsent: true }), /同意していないので、Google にはつながず/);
  assert.match(serviceStatusText({ selected: "google", lastError: failure, needsConsent: false }), /^Google につながりませんでした|^Google で読めなかった/);
  assert.equal(serviceStatusText({ selected: "elevenlabs", lastError: null, needsConsent: false }), null);
});
