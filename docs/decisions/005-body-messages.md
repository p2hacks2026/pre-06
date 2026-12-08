# 005: 体とバックエンドのメッセージは、`type` で分ける1つの形にする

- 日付：2026-12-07
- 決めた人：未定（[#13](https://github.com/p2hacks2026/pre-06/issues/13) の PR のレビューで決める。案を出したのは AI）
- もとにした資料：[開発ロードマップ](https://docs.google.com/document/d/1dUzV1gZ1YA06FZou2PKfc31ZDGXSEtoV196vi1jxDwQ/edit) 図R-6（メッセージの例）、[提案：土台を Tauri＋Rust にする](https://docs.google.com/document/d/1z2FmgKF2khofi9DeniZWTOcpF1TzXLgcPmduleMFpDI/edit) 7章

## 決めたこと

体（フロントエンド）とバックエンド（Rust）のやりとりは、`type` で種類を分ける JSON のメッセージにする。通り道は、向きごとに1本だけ。

| 向き | 通り道 | いまある種類 |
| --- | --- | --- |
| バックエンド → 体（NEMU. にしてほしいこと） | Tauri のイベント `body-command` | `walkTo`（x, y の真下まで、いまの高さのまま歩く）、`moveTo`（画面の中の x, y へ、歩いて跳び移る。y は足もとの高さ）、`jump`（その場でジャンプする）、`crouch`（しゃがんで立つ。`seconds` で長さ）、`tap`（ani_クリック：すばやく手を出して戻す。本当にはクリックしない）、`scroll`（後ろを向いて、シャッターを開け閉めするように全身でスクロールする）、`followCursor`（マウスカーソルを追いかける `chase`・カーソルになる `become`・やめる `off`）、`typeText`（キーボードで打っているように手を動かし、手もとに打った文字を出す。本当には打たない）、`pressAt`（x, y に手を伸ばして押す。[007](007-press-with-ui-automation.md)。`style` を付けると、後ろを向いて跳んで押す：`stretch` は背伸びしてから、`leap` は最初から大ジャンプ。このときは `release` を待たない。いま立っているところから跳ばなくても届く高さなら、`style` は使わず、ふつうに押す。下ろした手より低いところは、しゃがんで押す。足もとより下は、腹ばいになって手を下へ伸ばし、届かなければ、とびおりて落ちながら押す。落ちながら押すときも `release` を待たない）、`pressSample`（見本：`style` の動きで、画面のまん中の、いま立っているところから手が届かない高さを押す。足もとから測るので、高いところに立っていると、押す場所が画面の上の外になることがある）、`pressLowSample`（見本：いま立っているところの横の低いところを押す。`how` は `squat`（しゃがんで押す）・`prone`（腹ばいで押す）・`drop`（とびおりて落ちながら押す。床の近くにいるときは、先に高いところへ移る））、`release`（押したまま待つ手を戻す）、`say`（セリフと気持ち） |
| 体 → バックエンド（体で起きたこと） | Tauri のコマンド `body_event` | `ready`（準備ができた）、`clicked`（NEMU. がクリックされた）、`touched`（`pressAt` で手が届いた、`tap` で手がいちばん出た）、`done`（指示が終わった。途中で止められたかどうか付き） |

```json
{ "type": "walkTo", "id": 1, "x": 820, "y": 140 }
{ "type": "say", "text": "晴れだって！", "emotion": "happy" }
{ "type": "done", "id": 1, "interrupted": false }
```

- `x`・`y` は、NEMU. のウィンドウの左上からの CSS ピクセル（`y` は下向き）。ウィンドウはモニター全体を覆うので（[004](004-window-shape.md)）、画面の位置と同じになる。
- 指示に `id` を付けると、終わったときに体が `done` を返す。「押す前に NEMU. に場所を知らせ、着いてから押す」（ロードマップ 図R-2）は、`walkTo` に `id` を付けて `done` を待ち、`interrupted` が `false`（着いた）のときだけ押す形で作れる。
- `emotion` は VRM の表情の名前（`happy`・`angry`・`sad`・`relaxed`・`surprised`・`neutral`）。

形の定義は `app/src/messages.ts`（TypeScript）と `app/src-tauri/src/messages.rs`（Rust）の2か所にある。

## 理由

- ロードマップ 図R-6 の例と同じ形。形を先に決めておけば、フレームワークを替えることになっても、バックエンドはそのまま使える（提案 7章）。
- 通り道が1本なので、ブラウザだけで開いたときのダミーのバックエンド（`app/src/backend-mock.ts`）も、同じ形のメッセージを返すだけで済む。Rust を入れていない人も、同じ指示で動きを確かめられる。
- 種類を足しても、Tauri の権限の設定（capabilities）を変えなくてよい。

## 検討したほかの案

- 種類ごとに Tauri のコマンドとイベントを分ける（`walk_to`、`say` …）：Tauri のふつうの書き方。ただし種類が増えるたびに、登録・権限・ダミーの3か所が増える。

## 影響（変わること・注意すること）

- 種類を足すときは、`messages.ts` と `messages.rs` の両方に足し、受け取る側（`app/src/main.ts` の `handle`、`app/src-tauri/src/brain.rs`、`backend-mock.ts`）も直す。片方だけ直すと、もう片方で読めずに捨てられる。
- 座標は CSS ピクセル。Windows の UI Automation などで取った座標は物理ピクセルなので、バックエンドが拡大率で割ってから送る。
- `walkTo` は、いま立っている高さのまま歩くだけで、`y` は使わない（押す前に真下へ行くときに、高さを変えないため）。高さを変える画面の中の移動は `moveTo`（[#22](https://github.com/p2hacks2026/pre-06/issues/22)）。動きの作り方は [008](008-motion-by-code.md)。
- 新しい指示が来たら、前の同じ種類の指示は、そこで止めて `interrupted: true` の `done` を返す（待っている側が止まらないようにするため）。`walkTo` なら着いていないので、押す・触るなどの次の動きには進まない。
