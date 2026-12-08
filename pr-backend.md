**見てほしいこと**：Windows で、デスクトップに出ているウィンドウの上のふちが、NEMU. のウィンドウから見た正しい場所（CSS ピクセル）で返るか。

フロントエンド（座る動き）は別の PR（feature/304-sit）。この PR だけ入れても、見た目は何も変わらない。

## 試し方

1. [PR のインストーラー](https://github.com/p2hacks2026/pre-06/releases/download/pr-<この PR の番号>/NEMU-pr<この PR の番号>-setup.exe) を入れて起動する（手順は [docs/setup.md](https://github.com/p2hacks2026/pre-06/blob/main/docs/setup.md) の「PR のビルドを試す」）
2. NEMU. のウィンドウで開発者ツールを開き、`await window.__TAURI_INTERNALS__.invoke("window_ledges")` を実行する
3. 開いているウィンドウの数だけ、前にあるものから順に `{ id, left, right, y, open }` が返る

## 対応する Issue

Refs #304（座る動きのフロントエンドの PR で閉じる）

## やったこと

- `app/src-tauri/src/ledges.rs` を足し、コマンド `window_ledges` を作った
  - EnumWindows で、前にあるものから順にいちばん上のウィンドウを数える。見えないもの・最小化したもの・隠れている（cloaked）もの・ツールのウィンドウ・タイトルのないもの・NEMU. 自身・デスクトップ（Progman・WorkerW）とタスクバー（Shell_TrayWnd・Shell_SecondaryTrayWnd）は入れない
  - 見えている枠は DWMWA_EXTENDED_FRAME_BOUNDS で取る（GetWindowRect は見えない影の分だけ大きいので）。取れなければ GetWindowRect
  - 上のふちの高さで重なっている、前のウィンドウに隠れた部分を `open` から除く（24 物理ピクセルより短い残りは入れない）
  - NEMU. のウィンドウの左上からの CSS ピクセル（拡大率で割る）にして返す。Windows でないときは空
  - ウィンドウを数えるのでメインのスレッドを止めないよう、async のコマンドにした
- `lib.rs`・`build.rs`・`capabilities/default.json` にコマンドを足した

## 確認した手順

- [x] `cargo check --target x86_64-pc-windows-gnu` と `cargo clippy --target x86_64-pc-windows-gnu --all-targets -- -D warnings` が通る（Linux から mingw-w64 で）
- [x] 隠れた部分を除く計算と CSS ピクセルへの直し（`ledges_of`）のテスト 4 件が通る
- [ ] Windows の実機では、まだ動かしていない（拡大率 125%・150%、複数のモニター、最大化したウィンドウも）

## 自分で決めたこと

- 最大化したウィンドウも返す。上のふちが画面の上の端にあるので、頭が入らないふちはフロントエンドが座る候補から外す
- 腰かけているウィンドウが前のウィンドウに隠れても、そのまま返す（NEMU. は前に描かれるので、隠れても座ったままにする）

## レビューしてほしいところ

- `app/src-tauri/src/ledges.rs` の `top_windows`（入れるウィンドウの選び方）
