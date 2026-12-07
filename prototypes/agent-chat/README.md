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
