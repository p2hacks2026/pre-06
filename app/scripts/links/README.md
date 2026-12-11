# つなぎを測る道具

行動記録ファイル（`app/src/behavior-record.json`）の、つなぎ方の候補を、画面なしで動かして測ります。決めた理由は `docs/decisions/027-foot-planted-gait.md` にあります。

| ファイル | すること |
| --- | --- |
| `sweep.mjs` | 候補をまとめて測り、よいものを選ぶ。`--write` で行動記録ファイルに書く |
| `sim.mjs` | 候補を 1 つ動かして測る（測るものの一覧もここ） |
| `fuzz.mjs` | 動き A の途中で動き B を始めて、つなぎ目で体が飛んで見えるところを探す（A と B のすべての組み合わせ）。`--until <日時>` で、その時刻まで測りつづける |
| `bundle.mjs` | アプリのソースを、Node で動かせる形にまとめる |

`app/` で動かします。

```powershell
node scripts/links/sweep.mjs --write
```

人が見比べた点は、行動記録ファイルの `human` に 0〜1 で書きます。点を書いた候補は、`--write` で書きかえません。
