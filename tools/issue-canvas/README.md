# Issue マップ（Issue キャンバス）

GitHub の Issue を読んで、依存（`Depends on #番号`）を矢印でつないで見せるページ。開くたびに、いまの Issue を読む。

- 開く URL：https://p2hacks2026.github.io/pre-06/issue-canvas/
- 設定（リポジトリ、ラベル、列）：`index.html` の `CONFIG`

## 仮の Issue マップ

Issue をまとめて立てる・直す前に、まだ GitHub に書いていない案を、いまの Issue に重ねて見せる。GitHub の Issue は変わらない。

1. `tools/issue-canvas/drafts/<名前>.json` に案を書く（名前に使えるのは、半角の英数字と `-`・`_`・`.`）
2. そのブランチを push する（`main` にマージしなくてよい）
3. 見る人に、次の URL を送る。`ref` を省くと `main` を読む。`ref` に書けるのはブランチ名だけ（コミットの番号は使えない）

   ```
   https://p2hacks2026.github.io/pre-06/issue-canvas/?draft=<名前>&ref=<ブランチ名>
   ```

4. OK をもらって GitHub に書きこんだら、または案をやめたら、案のファイルを消す

push してから見えるようになるまで、5分ほどかかることがある。

### 案のファイルの形

```json
{
  "title": "この案の名前（ページの上に出る）",
  "issues": [
    { "number": 30, "deps": [27, 28, 29, 31] },
    { "number": 33, "title": "新しいタイトル" },
    { "number": 40, "labels": ["機能", "体験:◯◯"] },
    { "id": "script", "title": "新しく立てる Issue", "deps": [61, 68], "todo": ["やることを1行ずつ"] },
    { "number": 62, "deps": [38, "script"] },
    { "number": 20, "state": "closed" }
  ]
}
```

- `number`：いまある Issue を変えるとき。書いた項目だけが変わり、書かなかった項目はいまのまま
- `id`：新しく立てる Issue のとき。番号がまだないので、好きな名前を付ける。ほかの Issue の `deps` から、この名前で指せる。ページでは「仮1」「仮2」と出る
- `title`：タイトル
- `deps`：先に終わっている必要がある Issue（番号か `id`）。書くと、いまの依存を全部置きかえる
- `labels`：ラベル。書くと、いまのラベルを全部置きかえる。新しい Issue で省くと「機能」
- `todo`：やること（カードを押すと出る）
- `state`：`open` か `closed`

変わる Issue には「仮・変わる」、新しい Issue には「仮・新しい」の印が付く。カードを押すと、いまのタイトルや依存と並べて見られる。上の「仮で変わる」を押すと、印の付いた Issue だけが残る。
