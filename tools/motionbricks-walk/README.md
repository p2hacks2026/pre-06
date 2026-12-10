# ani_ゆっくり歩く のデータを作る

`app/src/characters/clips/slow-walk.json`（ani_ゆっくり歩く の 1 周の骨の角度）を、[MotionBricks](https://github.com/NVlabs/motionbricks) で作るスクリプトです。決めたことと理由は [027](../../docs/decisions/027-slow-walk-baked-motionbricks.md)。

MotionBricks のコードと学習済みの重みは、このリポジトリに入れません。アプリを動かす・ビルドするだけなら、ここの手順は要りません。

## 手順

NVIDIA の GPU がある PC で行います。

1. MotionBricks を clone して、MotionBricks の README のとおりに入れる（確かめたコミット：`54fc563aeaaf819a753d72cc9fdc6713989cdd43`）。サンプルの動き（BVH）は使わない。
2. このフォルダで、MotionBricks を入れた Python を使って、歩きの候補を作る（速さなどを変えた 100 本）。

   ```
   python make_walk.py --tokens 6-16 --speeds 0.9,1.0,1.1,1.2,1.3 --leads 1.8,2.0,2.2,2.4,2.6 --early 12,16,20,24 --seconds 25 --out slow-walk.npz
   ```

3. 候補の中から、つなぎ目のずれ・左右の差・足のすべりが小さい 1 周を選んで、JSON にする。

   ```
   python make_loop.py --src slow-walk.npz --vrm ../../app/public/models/nemu.vrm --out slow-walk.json
   ```

4. いっしょにできる `slow-walk-sticks.gif`（棒人間）で形を見て、よければ `slow-walk.json` を `app/src/characters/clips/` に置く。`.npz`・`.gif`・`.png` はコミットしない。

## 作り方

- MotionBricks は、目標のポーズを渡すと、そこまでの動きを作る。ここでは、骨格の T ポーズから腕を下ろした立ち姿を、決めた速さで前へ動かした 4 コマだけを目標にする。歩きの形はモデルが作る。
- 着く前に次の目標を置き直すのをくり返して、歩きつづけさせる。

## JSON の形

`tools/mixamo-json/convert.mjs` の JSON（`source`・`duration`・`hipsRest`・`frames`・`hips`・`bones`）に、次を足したもの。最後のコマは最初のコマと同じ。

| 欄 | 中身 |
| --- | --- |
| `hipsX`・`hipsZ` | 腰の左右・前後の揺れ（cm。`hips` と同じく `hipsRest` との比で使う） |
| `distance` | 1 周で体が進む距離（m。NEMU. の体での値） |
| `leg` | `distance` を出した体の、ももとすねの長さの合計（m）。ほかの体では、脚の長さの比で `distance` を直す |
