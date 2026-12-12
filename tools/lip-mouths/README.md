# リップシンクの口の絵

ネム・ネルカのモデルに、リップシンクの口の絵（あいうえお × 小さく・大きく、閉じる）を入れる道具。しくみは [docs/voice.md](../../docs/voice.md) の「リップシンク」、決めた理由は [039](../../docs/decisions/039-lip-sync.md)。

```sh
pip install pillow
python draw_mouths.py nemu nemu-lips.png
python draw_mouths.py nelka nelka-lips.png --nose nelka-mouth-atlas.png   # ネルカは鼻の先も写す（今の口の絵の並びから）
python build_vrm.py nemu-old.vrm nemu-lips.png ../../app/public/models/nemu.vrm
```

- `draw_mouths.py`：モデルの口の絵と同じ色（線・口の中・上あごの影・舌・上の歯）で、11 枚を描く。大きさや形は `STYLES` と `SHAPES` で変える
- `build_vrm.py`：口の絵の並び（8 × 2 マス）の下に 2 段足し、表情 `lipA1`〜`lipO2`・`lipN` を足す。口の絵がもう 8 × 4 マスなら何もしない（作り直すときは、口の絵を足す前のモデルにかける）
- モデルの口の絵の並びは、VRM（glb）の中の画像 `mouth_atlas`
