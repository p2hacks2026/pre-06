// NEMU. の記憶：エージェントによらない記憶を、HTTP の MCP サーバーとして出す（依存なし）。
// Claude Code も Codex も、この URL につないで remember・recall を呼ぶ。中身は memory.json に残る。
//
// 3 つの層
// - persona：NEMU. の性格・口調（persona.md、固定。ここからは書き換えない）
// - user：使う人について覚えていること（会話から足していく）
// - recent：最近の出来事の短いメモ（古いものから消す）
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const RECENT_MAX = 20;

export function loadPersona(dir) {
  return fs.readFileSync(path.join(dir, "persona.md"), "utf8");
}

export class Memory {
  constructor(file) {
    this.file = file;
    this.data = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : { user: [], recent: [] };
  }
  save() {
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
  remember(layer, text) {
    const list = this.data[layer];
    list.push({ text, at: new Date().toISOString() });
    if (layer === "recent") list.splice(0, Math.max(0, list.length - RECENT_MAX));
    this.save();
  }
  recall(query) {
    const pick = (list) =>
      list.filter((m) => !query || m.text.includes(query)).map((m) => `- ${m.text}`);
    const user = pick(this.data.user);
    const recent = pick(this.data.recent);
    return (
      `使う人について覚えていること:\n${user.join("\n") || "（まだない）"}\n` +
      `最近の出来事:\n${recent.join("\n") || "（まだない）"}`
    );
  }
}

const TOOLS = [
  {
    name: "remember",
    description:
      "NEMU. の記憶に書く。使う人について分かったこと（好み・よく頼むこと・名前など）は layer=user、今日あったことは layer=recent。1 回に 1 つ、短い文で。",
    inputSchema: {
      type: "object",
      properties: {
        layer: { type: "string", enum: ["user", "recent"] },
        text: { type: "string" },
      },
      required: ["layer", "text"],
    },
  },
  {
    name: "recall",
    description:
      "NEMU. の記憶を読む。query を入れるとその言葉をふくむものだけ、空なら全部。使う人について答える前に使う。",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
  },
];

/** MCP サーバーを 127.0.0.1 に立てる。返すのは URL と止める関数。onCall はログ用 */
export function serveMemory(memory, onCall = () => {}) {
  const secret = crypto.randomBytes(8).toString("hex");
  const route = `/mcp-${secret}`;
  const server = http.createServer((req, res) => {
    if (req.url !== route) return res.writeHead(404).end();
    if (req.method !== "POST") return res.writeHead(405).end();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const msg = JSON.parse(body);
      const reply = (result) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
      };
      if (msg.id === undefined) return res.writeHead(202).end(); // 通知
      switch (msg.method) {
        case "initialize":
          return reply({
            protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "nemu-memory", version: "0.1.0" },
          });
        case "ping":
          return reply({});
        case "tools/list":
          return reply({ tools: TOOLS });
        case "tools/call": {
          const { name, arguments: args = {} } = msg.params;
          onCall(name, args);
          let text;
          if (name === "remember") {
            memory.remember(args.layer === "recent" ? "recent" : "user", String(args.text));
            text = "覚えた";
          } else if (name === "recall") {
            text = memory.recall(args.query);
          } else {
            text = `知らない道具: ${name}`;
          }
          return reply({ content: [{ type: "text", text }] });
        }
        default:
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(
            JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } }),
          );
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}${route}`,
        close: () => server.close(),
      }),
    ),
  );
}
