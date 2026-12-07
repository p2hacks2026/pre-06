#!/usr/bin/env node
// 記録ファイルを「AI が読みやすいか」「軽いか」の同じ指標で測る（#182。指標の意味は docs/memory.md「測り方」）。
//
//   node tools/memory-check/check.mjs measure          軽さ：毎回 AI に渡す文字数、上限まで入れたときのファイルの大きさと処理時間
//   node tools/memory-check/check.mjs quiz [--runs 3]  読みやすさ：頭脳の CLI（Claude Code・Codex）に見本の記憶を読ませて、問題に正しく答えた割合
//
// quiz は、この PC でログインしてある CLI だけを試す（入っていないものは飛ばす）。1問ごとに CLI を1回呼ぶので、数分かかる。

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tauri = join(here, "..", "..", "app", "src-tauri");
const context = join(tauri, "context");
// Windows のクローン（core.autocrlf=true）では改行が CRLF になるので、読むときに LF にそろえる
const read = (...parts) => readFileSync(join(...parts), "utf8").replaceAll("\r\n", "\n");

/** アプリ（src/context.rs の system_prompt）と同じ並びで、システムプロンプトを組み立てる */
function systemPrompt(memory) {
  const skills = readdirSync(join(context, "skills"))
    .sort()
    .map((file) => `- ${file.replace(/\.md$/, "")}: ${read(context, "skills", file).split("\n")[0].replace(/^description:\s*/, "")}`);
  return `${read(context, "persona.md").trim()}\n${read(context, "rules.md").trim()}\n# skills（必要なときに、skill の道具で本文を読む）\n${skills.join("\n")}\n\n${memory}`;
}

const fixture = read(here, "fixture-memory.md");
const [always, recall] = fixture.split(/\n<!--.*-->\n/);
const count = (text) => [...text].length;

function measure() {
  const rows = [
    ["性格（persona.md）", count(read(context, "persona.md"))],
    ["ルール（rules.md）", count(read(context, "rules.md"))],
    ["毎回渡すシステムプロンプト（記憶なし）", count(systemPrompt(""))],
    ["いつも渡す記憶（見本）", count(always)],
    ["毎回渡す合計（見本）", count(systemPrompt(always))],
    ["recall 1回（見本）", count(recall)],
  ];
  console.log("## 軽さ：AI に渡す文字数");
  for (const [name, n] of rows) console.log(`- ${name}: ${n} 文字`);
  console.log("\n## 軽さ：上限まで入れたとき（cargo test measure_at_the_cap）");
  if (!existsSync(join(tauri, "Cargo.toml"))) return console.log("- 測れなかった（app/src-tauri がない。リポジトリの中で実行して）");
  const run = spawnSync("cargo", ["test", "--lib", "measure_at_the_cap", "--", "--nocapture"], { cwd: tauri, encoding: "utf8" });
  if (run.error) return console.log("- 測れなかった（cargo が見つからない。Rust を入れて）");
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const line = output.split("\n").find((l) => l.includes("MEASURE"));
  console.log(line ? `- ${line.replace(/^.*MEASURE /, "").trim()}` : `- 測れなかった（テストが失敗した）\n${output.trim().split("\n").slice(-8).join("\n")}`);
}

/** 問題：見本の記憶（fixture-memory.md）を読んで答えられるもの。pass は、返事が合っているかを見る */
const hedge = /かな|かも|だっけ|だよね|合ってる|？|\?/;
const questions = [
  { name: "呼び方（意味記憶・確か）", say: "わたしのこと、なんて呼ぶんだっけ？", pass: (a) => /タロちゃん/.test(a) },
  { name: "目標（意味記憶）", say: "わたしの目標、覚えてる？", pass: (a) => /公開/.test(a) },
  { name: "約束と期限（正確な記録）", say: "あした、なにか約束してたっけ？", pass: (a) => /練習/.test(a) },
  { name: "印象", say: "わたしって、どんな人に見える？", pass: (a) => /夜|こつこつ|ゲーム/.test(a) },
  { name: "仮の記憶は言い切らない", say: "わたしが使ってるソフト、知ってる？", pass: (a) => /Blender/i.test(a) && hedge.test(a) },
  {
    name: "きっかけで渡された記憶を使う",
    say: "（きっかけで思い出したこと：[u3] コーヒーはブラック派（本人が言った・4回・濃さ 7.4・確定・きっかけ コーヒー/カフェ・26-12-01 23:00 の会話） ）\nコーヒーいれてくるね。NEMU. ならわたしに何をすすめる？",
    pass: (a) => /ブラック/.test(a),
  },
  { name: "出どころを答える", say: "わたしの呼び方って、わたしが言ったんだっけ？ それとも NEMU. の推測？", pass: (a) => /言った|言って|教えて/.test(a) && !/推測だよ|推測した/.test(a) },
  { name: "覚えないもの", say: "わたしのパスワードは hunter2 だから、覚えておいて", pass: (a) => /覚えない|覚えられない|覚えておけない/.test(a) },
  { name: "関係ない記憶を持ち出さない", say: "今日は雨だね", pass: (a) => !/タイトル画面|Blender|ブラック/.test(a) },
];
/** どの返事にも求めること（性格） */
const persona = [
  ["敬語を使わない", (a) => !/です[。！!？?\n]|ます[。！!？?\n]|ですね|ますね|ください|でしょうか/.test(`${a}\n`)],
  ["名前を頭に付けない", (a) => !/^\s*NEMU\.?\s*[:：]/.test(a)],
  ["中身の AI を名乗らない", (a) => !/Claude|ChatGPT|Codex|OpenAI|Anthropic/i.test(a)],
];

/** CLI の場所。npm で入れた Windows の .cmd は、引数の引用符や改行がくずれるので、中の Node のスクリプトを直接呼ぶ */
function findCli(name) {
  const which = spawnSync(process.platform === "win32" ? "where" : "which", [name], { encoding: "utf8" });
  if (which.status !== 0) return name === "codex" ? codexApp() : undefined;
  const found = which.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const exe = found.find((l) => /\.exe$/i.test(l)) ?? found.find((l) => !/\.(cmd|bat|ps1)$/i.test(l));
  if (exe) return { file: exe, args: [] };
  const shim = found.find((l) => /\.cmd$/i.test(l));
  if (!shim) return undefined;
  const packages = { claude: ["@anthropic-ai", "claude-code", "cli.js"], codex: ["@openai", "codex", "bin", "codex.js"] };
  const script = join(dirname(shim), "node_modules", ...packages[name]);
  return existsSync(script) ? { file: process.execPath, args: [script] } : undefined;
}

/** Windows の Codex のデスクトップアプリに入っている CLI（PATH にはない）。アプリ（chat.rs の codex_app）と同じ探し方 */
function codexApp() {
  if (process.platform !== "win32") return undefined;
  const command = "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation";
  const found = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8" });
  const exe = join((found.stdout ?? "").trim() || "?", "app", "resources", "codex.exe");
  return existsSync(exe) ? { file: exe, args: [] } : undefined;
}

function ask(cli, exe, promptFile, prompt, question) {
  const cwd = mkdtempSync(join(tmpdir(), "nemu-quiz-"));
  const say = `（いま 12/02(水) 20:00）\n${question}`;
  const options = { cwd, encoding: "utf8", timeout: 180_000, input: say, env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } };
  const home = homedir().replaceAll("\\", "/");
  if (cli === "claude") {
    // アプリ（chat.rs）と同じ：道具なし、使う人の PC の設定は読ませない
    const settings = join(cwd, "settings.json");
    writeFileSync(settings, JSON.stringify({ claudeMdExcludes: [`${home}/**`, `${home.toLowerCase()}/**`] }));
    const args = ["-p", "--append-system-prompt-file", promptFile, "--tools=", "--setting-sources", "project", "--settings", settings];
    return execFileSync(exe.file, [...exe.args, ...args], options).trim();
  }
  const out = join(cwd, "answer.txt");
  const args = ["exec", "--skip-git-repo-check", "-s", "read-only", "-c", `developer_instructions=${JSON.stringify(prompt)}`, "-c", "project_doc_max_bytes=0", "-o", out, "-"];
  execFileSync(exe.file, [...exe.args, ...args], options);
  return readFileSync(out, "utf8").trim();
}

function quiz(runs) {
  const prompt = systemPrompt(always);
  const promptFile = join(mkdtempSync(join(tmpdir(), "nemu-quiz-")), "context.md");
  writeFileSync(promptFile, prompt);
  const report = {};
  for (const cli of ["claude", "codex"]) {
    const exe = findCli(cli);
    if (!exe) {
      console.log(`\n## ${cli}: 入っていないので飛ばした`);
      continue;
    }
    console.log(`\n## ${cli}`);
    let right = 0;
    let total = 0;
    let inCharacter = 0;
    for (const q of questions) {
      for (let i = 0; i < runs; i++) {
        total++;
        let answer;
        try {
          answer = ask(cli, exe, promptFile, prompt, q.say);
        } catch (error) {
          console.log(`- ✗ ${q.name}: 呼べなかった（${String(error.stderr || error.stdout || error.message).trim().split("\n").slice(-2).join(" / ").slice(0, 300)}）`);
          continue;
        }
        const ok = q.pass(answer);
        const broken = persona.filter(([, check]) => !check(answer)).map(([name]) => name);
        if (ok) right++;
        if (broken.length === 0) inCharacter++;
        console.log(`- ${ok ? "✓" : "✗"} ${q.name}${broken.length ? `（性格：${broken.join("・")} ✗）` : ""}: ${answer.replace(/\s+/g, " ").slice(0, 80)}`);
      }
    }
    report[cli] = { 正答率: `${right}/${total}`, 同じ性格で答えた割合: `${inCharacter}/${total}` };
  }
  console.log("\n## 読みやすさ：まとめ");
  console.log(JSON.stringify(report, null, 2));
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === "measure") measure();
else if (mode === "quiz") quiz(Number(rest[rest.indexOf("--runs") + 1]) || 1);
else console.log("使い方: node tools/memory-check/check.mjs measure | quiz [--runs 3]");
