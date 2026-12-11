# video/（発表で流す動画）

PV とデモ動画を [Remotion](https://www.remotion.dev/) で作る。ネムは録画せず、アプリの体（`app/public/models/nemu.vrm`）と動き（`app/src/actor.ts`）をそのまま動かして、コマごとのポーズを焼き出して写す（`src/nemu/bake.ts`。動きを点検するページの `record()` を使う）。色・「！」・チャットの見た目は `app/src/tokens.css` とアプリの部品と同じにする。

## 使い方（`video/` で）

1. `app/` で `npm ci` と `git lfs pull --include=app/public/models/nemu.vrm`（three・three-vrm・フォントは `app/node_modules` のものを使う）
2. `npm ci`
3. `npm run studio` でブラウザに編集画面が開く（コマを動かして見られる）
4. `npx remotion render PvDrop out/pv-drop.mp4` で書き出す

- BGM は `public/bgm.mp3`（Suno「Bouncy Bubblegum Bass」、150.1 BPM）。拍と区切りは `src/beats.ts`
- 30fps にしてある（1 拍がほぼ 12 コマ）

## ファイル

- `src/nemu/` ネムを焼き出す・写す（`camera.ts` が写す範囲）
- `src/fx/` 「！」・入力中の「…」・発言・きらきらのエフェクト
- `src/scenes/` 場面（`PvDrop` は PV の 0:09〜0:17）
