# memory-check

NEMU. の記録ファイル（記憶）を、変更のたびに同じ指標で測る道具（#182）。指標の意味と、いまの数字は [`docs/memory.md`](../../docs/memory.md) の「測り方」。

```sh
node tools/memory-check/check.mjs measure          # 軽さ：AI に渡す文字数、上限まで入れたときの大きさ・処理時間
node tools/memory-check/check.mjs quiz --runs 3    # 読みやすさ：Claude Code・Codex が見本の記憶を正しく読めた割合、同じ性格で答えた割合
```

- `fixture-memory.md` は、アプリが実際に作る形の見本（いつも渡す記憶と、recall の答え）。`app/src-tauri` の `cargo test fixture` が、いまの形と同じかを確かめる。形を変えたら `UPDATE_FIXTURE=1 cargo test fixture` で作り直し、`check.mjs` の問題も合わせる。
- `quiz` は、この PC でログインしてある CLI を1問ごとに1回呼ぶ（道具なし、使う人の PC の設定は読ませない）。数分かかる。
- 記録ファイルの形・ルール・性格の文を変える PR には、変更の前と後の `measure` と `quiz` の結果を書く。
