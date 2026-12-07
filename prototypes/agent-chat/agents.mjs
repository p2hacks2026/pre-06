// エージェントのハーネス（Claude Code・Codex）を起動しっぱなしにして、NEMU. のチャットから話しかける。
// どちらも同じ形で使える：start() → send(text, { onDelta, onTool }) を何回でも → interrupt() → close()
// ログインは使う人のサブスク（claude・codex にログイン済み）をそのまま使う。API キーは使わない。
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

/** PATH から CLI を探す。Windows の npm で入れた .cmd は shell 経由でしか起動できない */
function launch(name, args) {
  let exe = name;
  let shell = false;
  if (process.platform === "win32") {
    exe = findOnWindows(name);
    shell = !exe.endsWith(".exe");
  }
  // 引数には空白や日本語を入れない（shell 経由でも崩れないように）
  return spawn(exe, args, { stdio: ["pipe", "pipe", "pipe"], shell, windowsHide: true });
}

/** PATH から探す。なければ、インストーラーが入れる場所（PATH に入っていないことがある）を見る */
function findOnWindows(name) {
  let found = [];
  try {
    found = execFileSync("where.exe", [name], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  } catch {
    // 見つからないと where.exe は失敗する
  }
  const extra = {
    // Claude Code のネイティブインストーラー
    claude: [path.join(os.homedir(), ".local", "bin", "claude.exe")],
  }[name] ?? [];
  const exe = found.find((p) => p.endsWith(".exe")) ?? found[0] ?? extra.find((p) => fs.existsSync(p));
  if (!exe) throw new Error(`${name} が見つからない。入れてログインしておいてね`);
  return exe;
}

/** 1 行 1 JSON を読む */
function lines(stream, onJson) {
  readline.createInterface({ input: stream }).on("line", (line) => {
    if (!line.trim()) return;
    try {
      onJson(JSON.parse(line));
    } catch {
      // JSON でない行（警告など）は捨てる
    }
  });
}

// ---------------------------------------------------------------------------
// Claude Code：claude -p --input-format stream-json --output-format stream-json
// 1 つのプロセスに、user メッセージを 1 行ずつ送ると、同じセッションで続けて答える。
// 止めるのは control_request の interrupt。
export class ClaudeAgent {
  label = "Claude Code";

  constructor({ persona, mcpUrl, model }) {
    this.persona = persona;
    this.mcpUrl = mcpUrl;
    this.model = model;
  }

  async start() {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "nemu-claude-"));
    const personaFile = path.join(work, "persona.md");
    fs.writeFileSync(personaFile, this.persona);
    const mcpFile = path.join(work, "mcp.json");
    fs.writeFileSync(
      mcpFile,
      JSON.stringify({ mcpServers: { nemu_memory: { type: "http", url: this.mcpUrl } } }),
    );
    const args = [
      "-p",
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--append-system-prompt-file", personaFile,
      "--strict-mcp-config", "--mcp-config", mcpFile,
      // おしゃべりなので、組みこみの道具（Bash・ファイル）は渡さない。記憶の道具だけ、聞かずに使える
      "--tools=",
      "--allowedTools", "mcp__nemu_memory__remember,mcp__nemu_memory__recall",
    ];
    if (this.model) args.push("--model", this.model);
    this.proc = launch("claude", args);
    this.proc.stderr.on("data", (d) => (this.stderr = (this.stderr ?? "") + d));
    lines(this.proc.stdout, (j) => this.#onEvent(j));
    this.exited = new Promise((r) => this.proc.on("exit", r));
  }

  #onEvent(j) {
    const turn = this.turn;
    if (j.type === "system" && j.subtype === "init") this.sessionId = j.session_id;
    if (!turn) return;
    if (j.type === "stream_event" && j.event?.type === "content_block_delta" && j.event.delta?.text) {
      turn.first ??= Date.now();
      turn.onDelta?.(j.event.delta.text);
    } else if (j.type === "assistant") {
      for (const c of j.message?.content ?? []) {
        if (c.type === "tool_use") turn.onTool?.(c.name.replace(/^mcp__nemu_memory__/, ""), c.input);
      }
    } else if (j.type === "result") {
      this.turn = null;
      turn.resolve({
        ok: j.subtype === "success",
        text: j.result ?? "",
        ms: Date.now() - turn.start,
        firstMs: turn.first ? turn.first - turn.start : null,
        error: j.subtype === "success" ? null : j.subtype,
      });
    }
  }

  send(text, { onDelta, onTool } = {}) {
    return new Promise((resolve) => {
      this.turn = { start: Date.now(), onDelta, onTool, resolve };
      this.proc.stdin.write(
        JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n",
      );
    });
  }

  interrupt() {
    this.proc.stdin.write(
      JSON.stringify({ type: "control_request", request_id: `i${Date.now()}`, request: { subtype: "interrupt" } }) + "\n",
    );
  }

  async close() {
    this.proc.stdin.end();
    await Promise.race([this.exited, new Promise((r) => setTimeout(r, 3000))]);
    this.proc.kill();
  }
}

// ---------------------------------------------------------------------------
// Codex：codex app-server（JSON-RPC 2.0 を 1 行 1 JSON で。"jsonrpc" の欄は付けない）
// initialize → initialized → thread/start → turn/start を何回でも。止めるのは turn/interrupt。
// 承認の問い合わせ（サーバーからのリクエスト）は、ここで答える（記憶の道具は聞かずに通す）。
export class CodexAgent {
  label = "Codex";
  #next = 1;
  #pending = new Map();

  constructor({ persona, mcpUrl, model }) {
    this.persona = persona;
    this.mcpUrl = mcpUrl;
    this.model = model;
  }

  #request(method, params) {
    const id = this.#next++;
    this.proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    return new Promise((resolve, reject) => this.#pending.set(id, { resolve, reject }));
  }

  #notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ method, params }) + "\n");
  }

  async start() {
    this.cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nemu-codex-"));
    this.proc = launch("codex", ["app-server"]);
    this.proc.stderr.on("data", (d) => (this.stderr = (this.stderr ?? "") + d));
    this.serverRequests = [];
    lines(this.proc.stdout, (j) => this.#onMessage(j));
    this.exited = new Promise((r) => this.proc.on("exit", r));

    this.info = await this.#request("initialize", {
      clientInfo: { name: "nemu", title: "NEMU.", version: "0.1.0" },
      capabilities: null,
    });
    this.#notify("initialized", {});
    this.account = await this.#request("account/read", { refreshToken: false });
    const thread = await this.#request("thread/start", {
      cwd: this.cwd,
      model: this.model ?? null,
      approvalPolicy: "never",
      sandbox: "read-only",
      developerInstructions: this.persona,
      ephemeral: true,
      config: {
        "mcp_servers.nemu_memory.url": this.mcpUrl,
        "mcp_servers.nemu_memory.default_tools_approval_mode": "approve",
      },
    });
    this.threadId = thread.thread.id;
  }

  #onMessage(j) {
    // 返事
    if (j.id !== undefined && j.method === undefined) {
      const p = this.#pending.get(j.id);
      this.#pending.delete(j.id);
      if (j.error) p?.reject(new Error(`${j.error.code} ${j.error.message}`));
      else p?.resolve(j.result);
      return;
    }
    // サーバーからのリクエスト（承認など）
    if (j.id !== undefined && j.method) {
      this.serverRequests.push(j.method);
      this.proc.stdin.write(JSON.stringify({ id: j.id, result: this.#answer(j.method) }) + "\n");
      return;
    }
    // 通知
    const turn = this.turn;
    const p = j.params ?? {};
    if (j.method === "turn/started") this.turnId = p.turn?.id;
    if (!turn) return;
    if (j.method === "item/agentMessage/delta") {
      turn.first ??= Date.now();
      turn.onDelta?.(p.delta);
    } else if (j.method === "item/started" && p.item?.type === "mcpToolCall") {
      turn.onTool?.(p.item.tool, p.item.arguments);
    } else if (j.method === "item/completed" && p.item?.type === "agentMessage") {
      turn.text = p.item.text;
    } else if (j.method === "turn/completed") {
      this.turn = null;
      turn.resolve({
        ok: p.turn?.status === "completed",
        text: turn.text ?? "",
        ms: Date.now() - turn.start,
        firstMs: turn.first ? turn.first - turn.start : null,
        error: p.turn?.error?.message ?? (p.turn?.status === "completed" ? null : p.turn?.status),
      });
    }
  }

  /** 承認の問い合わせへの答え。おしゃべりでは、記憶の道具だけが来るはずなので通す。コマンドとファイルの変更は断る */
  #answer(method) {
    switch (method) {
      case "mcpServer/elicitation/request":
        return { action: "accept", content: {}, _meta: null };
      case "item/commandExecution/requestApproval":
      case "item/fileChange/requestApproval":
        return { decision: "decline" };
      default:
        return {};
    }
  }

  send(text, { onDelta, onTool } = {}) {
    return new Promise((resolve, reject) => {
      this.turn = { start: Date.now(), onDelta, onTool, resolve };
      this.#request("turn/start", {
        threadId: this.threadId,
        input: [{ type: "text", text, text_elements: [] }],
      }).catch((e) => {
        this.turn = null;
        reject(e);
      });
    });
  }

  /** 記憶の MCP サーバーにつながっているか（道具の一覧つき） */
  mcpStatus() {
    return this.#request("mcpServerStatus/list", { threadId: this.threadId, detail: "toolsAndAuthOnly" });
  }

  interrupt() {
    return this.#request("turn/interrupt", { threadId: this.threadId, turnId: this.turnId });
  }

  async close() {
    this.proc.stdin.end();
    await Promise.race([this.exited, new Promise((r) => setTimeout(r, 3000))]);
    this.proc.kill();
  }
}
