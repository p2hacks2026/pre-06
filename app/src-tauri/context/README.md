# AI に渡すもの（コンテキスト）

頭脳の CLI（Claude Code・Codex）に渡す文。`src/context.rs` が組み立てて、どの CLI にも同じものを渡す。決めたわけは `docs/decisions/013-memory-and-context-rules.md`。

| ファイル | 中身 | 渡し方 |
| --- | --- | --- |
| `rules.md` | 守るルール（性格より先） | いつも |
| `persona.md` | 性格・口調（中身は人が決める） | いつも |
| `skills/*.md` | 手順書。1行目が `description: いつ読むか`、2行目からが本文 | 名前と description だけいつも。本文は `skill` の道具で必要なとき |
| （記憶） | `memory.rs` が選んだ「いま覚えていること」 | いつも |

skills を足すときは、`skills/` にファイルを置いて `src/context.rs` の `SKILLS` に1行足す。
