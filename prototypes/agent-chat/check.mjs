// 確かめる：node check.mjs claude codex（順番を入れかえてもよい。1 つだけでもよい）
// 1 つ目のエージェントに好きなものを覚えさせ、同じ会話で思い出させる →
// 2 つ目のエージェント（別のプロセス・別の会社の AI）が、NEMU. の記憶から同じことを答えられるか → 途中で止められるか
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeAgent, CodexAgent } from "./agents.mjs";
import { Memory, serveMemory, loadPersona } from "./memory.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const names = process.argv.slice(2).length ? process.argv.slice(2) : ["claude", "codex"];
const memoryFile = path.join(os.tmpdir(), `nemu-memory-check-${Date.now()}.json`);
const memory = new Memory(memoryFile);
const server = await serveMemory(memory, (name, args) => log(`  [記憶の道具] ${name} ${JSON.stringify(args)}`));
const persona = loadPersona(here);
const make = (name) =>
  name === "codex"
    ? new CodexAgent({ persona, mcpUrl: server.url })
    : new ClaudeAgent({ persona, mcpUrl: server.url, model: process.env.CLAUDE_MODEL });

function log(...a) {
  console.log(...a);
}

async function say(agent, text) {
  log(`\n> ${text}`);
  process.stdout.write(`NEMU.（${agent.label}）: `);
  const r = await agent.send(text, {
    onDelta: (d) => process.stdout.write(d),
    onTool: (name, args) => process.stdout.write(`\n  [道具を呼ぶ] ${name} ${JSON.stringify(args ?? {})}\n  `),
  });
  log(`\n  → ok=${r.ok} 最初の文字まで ${r.firstMs ?? "-"} ms / 全部で ${r.ms} ms${r.error ? ` / ${r.error}` : ""}`);
  return r;
}

async function interruptCheck(agent) {
  log(`\n> （止める確認）1 から 300 まで、数字を全部ならべて`);
  let chars = 0;
  let sent = false;
  const r = await agent.send("1 から 300 まで、数字を全部ならべて", {
    onDelta: (d) => {
      chars += d.length;
      if (chars > 40 && !sent) {
        sent = true;
        log(`\n  （${chars} 文字で止める）`);
        agent.interrupt();
      }
    },
  });
  log(`  → 止まった: ok=${r.ok} ${r.error ?? ""} ${r.ms} ms`);
  await say(agent, "止めてごめんね。ひとことだけ返して");
}

try {
  const [first, second] = names.map(make);
  log(`記憶の MCP サーバー: ${server.url}\n記憶のファイル: ${memoryFile}`);

  log(`\n=== 1. ${first.label}：覚えさせて、同じ会話で思い出させる`);
  let t = Date.now();
  await first.start();
  log(`起動 ${Date.now() - t} ms${first.account ? ` / アカウント ${JSON.stringify(first.account.account?.type)} ${first.account.account?.planType ?? ""}` : ""}`);
  await say(first, "ねえ、わたしの好きな食べ物はカレーで、好きな色は水色だよ。覚えておいてね");
  await say(first, "さっき言った好きな色、なんだっけ？");
  if (!second) await interruptCheck(first);
  await first.close();

  if (second) {
    log(`\n=== 2. ${second.label}：別の AI が、NEMU. の記憶から答えられるか`);
    t = Date.now();
    await second.start();
    log(`起動 ${Date.now() - t} ms${second.account ? ` / アカウント ${second.account.account?.type} ${second.account.account?.planType ?? ""}` : ""}`);
    await say(second, "わたしの好きな食べ物、覚えてる？");
    log(`\n=== 3. ${second.label}：答えの途中で止める`);
    await interruptCheck(second);
    if (second.serverRequests?.length) log(`承認の問い合わせ: ${second.serverRequests.join(", ")}`);
    await second.close();
  }

  log(`\n=== 記憶の中身\n${fs.readFileSync(memoryFile, "utf8")}`);
} catch (e) {
  log(`\n失敗: ${e.stack ?? e}`);
  process.exitCode = 1;
} finally {
  server.close();
}
