# mocap-wander

QuickMagic（動画から 3D の動きを作るサービス）で書き出した FBX（Girl FBX。骨は 3ds Max の Biped）から、待機の動き `wander`（[`docs/motions.md`](../../docs/motions.md)）のデータ `app/src/characters/clips/wander-mocap.json` を作る。FBX はリポジトリに入れない。

```
bash tools/mocap-wander/run.sh <入力.fbx>
```

`app/` の `npm install` と、Python の numpy・scipy が要る。

| ファイル | すること |
| --- | --- |
| `dump.mjs` | FBX を three.js の FBXLoader で読み、各コマの骨のワールドの位置と回転を取り出す |
| `retarget.py` | 骨の位置から向きを決めて、VRM の正規化した骨（T ポーズで回転 0）の回転に付けかえる。最初のコマが T ポーズではない（Original Pose）ので、骨の回転そのままではなく、位置で合わせる |
| `process.py` | 最初の向きを正面にそろえ、最後に、向きを変えて歩く所を左右入れかえてつなぎ、正面へ戻す |
| `finish.py` | 戻る歩きに位置のずれを割りふって元の場所に戻す、細かいふるえを取る、腕を下ろして立った形からの出入りを足す、床についた足を止めて脚を IK で合わせる |
| `pack.py` | 1 秒 15 コマにして、アプリの JSON の形にする |
| `fk.py`・`nemu-skeleton.json` | NEMU. の骨の長さ（T ポーズの骨の位置）と、骨の位置の計算 |
