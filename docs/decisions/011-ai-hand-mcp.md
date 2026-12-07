# 011: AI の手は MCP サーバーとしてアプリの中に置き、AI はサブスクの CLI を起動して使う

- 日付：2026-12-07
- 決めた人：未定（[#14](https://github.com/p2hacks2026/pre-06/issues/14) の PR のレビューで決める。案を出したのは AI）
- もとにした資料：[#36](https://github.com/p2hacks2026/pre-06/issues/36) の試作（`feature/36-ai-action-prototype` の `prototypes/ai-action/`、三浦さん）、[007: 押す場所は Windows UI Automation で先に取る](007-press-with-ui-automation.md)

## 決めたこと

- 手（AI の指示を受けて、マウスやキーボードを操作する部分）は、MCP サーバーとして NEMU. のアプリの中に置く（`app/src-tauri/src/hand.rs`）。`127.0.0.1` の HTTP（Streamable HTTP）で待つ。MCP は `rmcp`、HTTP は `axum`。
- AI は、使う人のサブスクの CLI（`claude -p` か `codex exec`）を NEMU. が起動して使う（`app/src-tauri/src/ai.rs`）。手の URL を設定で渡し、手の道具は前もって許可しておく（Claude Code は `--allowedTools`、Codex は `default_tools_approval_mode=approve`）。AI の操作のたびに人に聞かない。
- 手の道具は「画面を読む（`read_screen`）・押す（`click`）・文字を入れる（`type_text`）・スクロール（`scroll`）・話す（`say`）」。押す先は座標ではなく、読んだ一覧の番号で指す。
- 手が読む・押すのは、NEMU. が開いた専用の Chrome のウィンドウの中だけ。画面は UI Automation（`uiautomation`）で読み、マウスとキーボードは `enigo` で動かす（#36 の試作と同じ）。
- 押す・入れる・スクロールは、NEMU. が体で演じてから本当に行う（`app/src-tauri/src/perform.rs`。押す場所の真下まで歩く → 手を伸ばす → 手が届いたら押す → 着地）。押す前に使う人の承認は取らない。止めたいときは NEMU. をクリックする。

## 理由

- アプリの中に置けば、AI の「押したい」がそのまま NEMU. の体に届く。#36 の試作は MCP サーバーと NEMU. が別のプロセスで、ファイルを 10 ms ごとに見てやりとりしていた。
- stdio の MCP サーバーは AI の CLI が子プロセスとして起動するので、動いている NEMU. とは別のプロセスになる。HTTP なら、AI の CLI が動いている NEMU. につなぎにくる。Claude Code も Codex も、HTTP の MCP サーバーを設定でつなげる。
- 番号で指すと、AI は読んだ一覧にないところを押せない。押す直前に場所を読み直すので、ページが動いても読んだものを押せる。
- UI Automation とマウスを Rust のクレートで扱うと、PowerShell を毎回起動する時間（1 回 0.5〜1 秒、007）がかからない。#36 の試作で、Windows で動くことを確かめ済み。
- 承認を取らないのは、こうのすけの判断（2026-12-07、「いちいちユーザーに聞かなくていい」）。

## 検討したほかの案

- stdio の MCP サーバーを別の実行ファイルにして、NEMU. とはファイルや名前付きパイプでやりとりする（#36 の試作の形）：プロセスが2つになり、やりとりの仕組みを自分で作ることになる。
- `claude -p` に毎回スクリーンショットを渡して、次の操作を JSON で返させる：MCP を使わずに済むが、1手ごとに CLI を起動しなおすので遅く、会話も続かない。
- 007 の PowerShell のスクリプトを広げる：起動の時間が毎回かかり、画面の一覧を読むのに向かない。

## 影響（変わること・注意すること）

- 使う人は、Claude Code か Codex を入れて、自分のアカウントでログインしておく。NEMU. はログインを共有したり、アプリに埋め込んだりしない（要件定義 1章「守ること」）。
- 定型のデモ（`demo.rs`）はいまも 007 の PowerShell で押す。手が 2 つあるので、AI の手で動くと確かめられたら、デモもこちらに寄せる。
- 画面を読むのは UI Automation の一覧だけで、スクリーンショットは使っていない。画像やキャンバスでできたページは読めない。
- 手の MCP サーバーは、AI に任せているあいだだけ道具を受け付ける。URL には毎回ちがう文字を入れる。
- 道具の呼び出しと時間は `%TEMP%\nemu-ai-<時刻>.log` に残る。AI の CLI のエラー出力も同じファイルに入る。
