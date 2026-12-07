// NEMU. と話す（試作のチャット画面のかわり）：node chat.mjs codex か node chat.mjs claude
// 話している途中で「/claude」「/codex」と打つと中身の AI を入れかえる。記憶（memory.json）はそのまま。
// 「/memory」で記憶の中身、「/quit」でおわり。答えの途中で Ctrl+C を押すと、その答えを止める。
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { ClaudeAgent, CodexAgent } from "./agents.mjs";
import { Memory, serveMemory, loadPersona } from "./memory.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const memory = new Memory(path.join(here, "memory.json"));
const server = await serveMemory(memory, (name, args) => console.log(`\n  （記憶の道具 ${name} ${JSON.stringify(args)}）`));
const persona = loadPersona(here);
const make = (name) =>
  name === "codex" ? new CodexAgent({ persona, mcpUrl: server.url }) : new ClaudeAgent({ persona, mcpUrl: server.url });

let agent = make(process.argv[2] ?? "claude");
let busy = false;
await agent.start();
console.log(`NEMU.（中身：${agent.label}）と話せるよ。/claude・/codex で入れかえ、/memory で記憶、/quit でおわり`);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
rl.on("SIGINT", () => (busy ? agent.interrupt() : rl.close()));
rl.prompt();
rl.on("line", async (line) => {
  const text = line.trim();
  if (!text) return rl.prompt();
  if (text === "/quit") return rl.close();
  if (text === "/memory") {
    console.log(memory.recall());
    return rl.prompt();
  }
  if (text === "/claude" || text === "/codex") {
    await agent.close();
    agent = make(text.slice(1));
    await agent.start();
    console.log(`中身を ${agent.label} にしたよ（記憶はそのまま）`);
    return rl.prompt();
  }
  busy = true;
  process.stdout.write("NEMU.: ");
  const r = await agent.send(text, { onDelta: (d) => process.stdout.write(d) });
  busy = false;
  console.log(r.ok ? "" : `\n（${r.error}）`);
  rl.prompt();
});
rl.on("close", async () => {
  await agent.close();
  server.close();
  process.exit(0);
});
