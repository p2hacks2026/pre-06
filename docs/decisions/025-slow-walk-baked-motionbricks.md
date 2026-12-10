# 025: ani_ゆっくり歩く は、MotionBricks で作った動きの骨の角度を入れたデータで動かす

- 日付：2026-12-10
- 決めた人：動きを足すことと名前は タコ山田（`noriakiumei`）。「382はゆっくり歩行として新たなアニメーションでついか」「それぞれで向きの補正」（2026-12-10、[Issue #382](https://github.com/p2hacks2026/pre-06/issues/382)）。データの持ち方とつなぎ方は AI の案（PR で確認）
- 前の決定：[008: NEMU. の動きは、コードで骨を回して作る](008-motion-by-code.md)、[019: ani_よじ上る のデータ](019-climb-with-baked-mixamo.md)、[024: ani_歩く の足](024-foot-planted-gait.md)

## 決めたこと

- ani_ゆっくり歩く の形は、[MotionBricks](https://github.com/NVlabs/motionbricks)（NVIDIA の、動きを作る AI）で作った歩き 1 周（1.1 秒）を使う。VRM の正規化した骨の角度と腰の揺れだけを JSON（`app/src/characters/clips/slow-walk.json`）にして入れる。MotionBricks のコードと重みは入れない。作り方は [`tools/motionbricks-walk/`](../../tools/motionbricks-walk/README.md)。
- 速さは、足がすべらない速さ（画面の NEMU. で 1.01 m/s、223 px/秒。ani_歩く は 300 px/秒）にする。1 周で進む距離は、体の脚の長さに合わせて決める。データの時間は、体が進んだ距離で進める。加速と減速は ani_歩く と同じ計画（`planWalk`）を使う。
- 向きは ani_歩く と同じ決め方（024）にする。データの腰の向きは使わない。
- データの形になるのは、進む向きへ向ききって速さが乗ってから、着く少し前まで。歩き出す前の踏み替え・すぐそばへの移動・止まる最後の数歩は、ani_歩く の足の運び（`gait.ts`）のまま。替わるのは、足が床に着くとき。
- 足は、床についているあいだ、着いた場所に残す。データの形から床に合わせて直すのは、足の場所と傾き、足首と腰の高さだけ（`slow-walk.ts`）。モデルごとに脚や靴の形がちがっても、すべったり床に沈んだりしないようにするため。

## 理由

- ゆっくり歩くときの、腰・背骨・腕のゆるい連動は、コードで骨を回して作るより、人の動きから学んだモデルのほうが自然に見えた（比較の GIF は PR）。
- 骨の角度だけなら 1 周で小さなファイル 1 つで済み、アプリを動かす PC に MotionBricks も GPU も要らない。

### ライセンス

| もの | ライセンス | このリポジトリに |
| --- | --- | --- |
| MotionBricks のコード | Apache License 2.0 | 入れない（`tools/motionbricks-walk/` は、それを呼び出すスクリプト） |
| 学習済みの重み | NVIDIA Open Model License（MotionBricks の README での名前は NVIDIA Open Model Agreement） | 入れない |
| サンプルの動き（BVH） | NVIDIA Sample Data Evaluation License（評価・試すためだけ） | 入れない。データを作るときにも使っていない |
| 作った動き（`slow-walk.json`） | 重みで作った出力 | 入れる |

## 検討したほかの案

- サンプルの BVH を目標にして作る：評価のためだけのライセンスなので、使わない。
- ani_歩く をこの歩きに置き換える：024 のとおり、置き換えない。
- 足もデータのまま動かす：体の大きさや靴の形がデータの体とちがうので、つま先が床をこすった。

## 影響（変わること・注意すること）

- 体が ani_ゆっくり歩く の速さ（`slowWalkSpeed`）を持たないときは、ani_歩く で歩く。
- ちがう速さの歩きがほしいときは、`tools/motionbricks-walk/` で作り直す。速さだけ変えると、足がすべる。
