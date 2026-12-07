# 試作：NEMU. のチャットの中身を、Claude Code・Codex のハーネスにそのまま任せる（#138）

NEMU. のチャット画面（#139）は NEMU. 側で作り、返事を作る中身は、使う人がログインした Claude Code か Codex を起動しっぱなしにして使う。
記憶はエージェント側ではなく NEMU. 側に置き、MCP の道具（`remember`・`recall`）で、どちらの AI からも同じ記憶を読み書きする。
決まったら、アプリ本体（`app/src-tauri/`）に Rust で作り直して、この試作は消す。

## 試す

Node.js（22 以上）と、`claude`・`codex` のどちらか（両方あると全部試せる）を入れて、自分のアカウントでログインしておく。npm install は要らない。

```
node check.mjs claude codex   # Claude に覚えさせて、Codex が思い出せるか・途中で止められるか
node check.mjs codex claude   # 逆向き
node chat.mjs codex           # 自分で話す。/claude・/codex で中身を入れかえ（記憶はそのまま）、/memory、/quit
```

## ファイル

- `agents.mjs`：エージェントを起動しっぱなしにして話しかける（`ClaudeAgent`・`CodexAgent`、どちらも `start`・`send`・`interrupt`・`close`）
- `memory.mjs`：NEMU. の記憶の MCP サーバー（`127.0.0.1` の HTTP、依存なし）
- `persona.md`：NEMU. の性格・口調（記憶の 1 層目、固定）

## 確かめたこと（2026-12-07）

ノート PC（Windows、Claude Code 2.1.319・claude.ai の Max プラン、codex-cli 0.167.0・ChatGPT の Team プラン、API キーなし）で `check.mjs` を両方向に動かした。

| 確かめたこと | Claude Code（`claude -p` の stream-json） | Codex（`codex app-server`） |
| --- | --- | --- |
| 起動しっぱなしで、続けて話しかけると前をふまえて答える | できた | できた |
| NEMU. の人格を渡す | `--append-system-prompt-file` | `thread/start` の `developerInstructions` |
| 記憶の MCP サーバーにつないで、聞かれずに道具を呼ぶ | `--mcp-config`＋`--allowedTools` | `thread/start` の `config` に `mcp_servers.<名前>.url` と `default_tools_approval_mode=approve` |
| 片方に覚えさせたことを、もう片方が答える | できた（両方向） | できた（両方向） |
| 答えの途中で止めて、そのあと続ける | `control_request` の `interrupt`。結果は `error_during_execution` になるので、本当のエラーと見分ける | `turn/interrupt`。結果は `interrupted` |
| 返事が少しずつ届く | `--include-partial-messages` の `content_block_delta` | `item/agentMessage/delta` |
| 最初の文字まで／全部で（各 1 回） | 0.8〜6.1 秒／4.6〜8.8 秒 | 1.5〜3.8 秒／2.9〜9.6 秒 |

- `claude.exe` は `%USERPROFILE%\.local\bin` に入っていて、PATH に入っていないことがある（そこも探すようにした）
- Codex の app-server は、`codex app-server generate-ts --out <フォルダ>` で、その版の全部の型（リクエスト・通知）を出せる
- まだ：Claude Desktop の中ではなく、ふつうのターミナルや NEMU. 本体から起動したとき
