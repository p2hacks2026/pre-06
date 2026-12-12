# NEMU. PV 06 の続きから編集する

**編集の基準は `NEMU. PV 06.mp4`、次の書き出し名は `NEMU. PV 07.mp4`。**
全長は 1分16秒（1920 × 1080、30 fps、2,280フレーム）。変更を依頼された部分だけを編集し、指定がなければ音声と他のシーンを維持する。以降も 08、09 と連番にし、前の版を残す。

## 準備

このブランチは公開されている。映像と編集用の画像は別送の **`NEMU. PV 06 - media.zip`** に入っている。通常の編集にはその中の PV 06 だけで足りる。GitHub のソース ZIP だけでは完成映像は手に入らない。

1. Windows x64 に Git、Git LFS、Node.js 22 以降を用意する。別の作業中のチェックアウトと混ざらないように新しいフォルダに取得する。

   ```powershell
   git clone -b video/nemu-pv-06 https://github.com/p2hacks2026/pre-06.git nemu-video
   Set-Location nemu-video
   git switch -c video/nemu-pv-07
   Set-Location video/nemu-pv
   npm ci --ignore-scripts
   ```

2. 受け取った素材 ZIP をこのフォルダへ展開する。展開後の配置は次のとおり。

   ```text
   video/nemu-pv/
     pv.mjs
     media/
       NEMU. PV 06.mp4    編集の基準。白飛び補正済み
       NEMU. PV 05.mp4    補正前。明るさの再調整用
       plates/            冒頭とふれあいシーン用の下絵
   ```

3. `node pv.mjs check` を実行する。映像ファイルの SHA-256、解像度、長さ、音声形式を確認し、05 もあれば両版の AAC を照合する。照合値と区間の定義は [project.json](project.json) にある。

素材 ZIP の SHA-256 は `f5dd8babc90a96db4efae64c075d489cfb5f3da257243effaa05ff919410d969`。素材・中間ファイル・出力先の `media/`、`.work/`、`out/` は Git の対象外。

## シーン単位の編集

`node pv.mjs split` で `out/clips/` に無音の映像 7 本と通しの音声 `audio.m4a` を書き出す。再エンコードは行わない。全映像フレームと音声の一致を自動検査する。再確認は `node pv.mjs verify-clips`。同名フォルダがある場合は退避してから実行する。

編集ソフトは 30 fps 固定、Rec.709、映像のレンジはリミテッドで設定する。分割した映像を番号順に隙間なく置き、音声を 0 秒に合わせる。フレームは 0 始まりで、下表の終了フレームも含む。

| 素材 | 開始秒 | フレーム | 枚数 | 編集内容 |
|---|---:|---:|---:|---|
| 01-intro | 0.000 | 0–207 | 208 | 右に通常顔のアップ。左に「タスクがなくても 開きたくなるAI」とグラデーションのロゴ |
| 02-touch | 6.933 | 208–761 | 554 | 通常顔、撫でている間の笑顔、頭をぶつけた後の困り顔と下移動 |
| 03-voice | 25.400 | 762–1098 | 337 | 声でパソコン操作 |
| 04-calendar | 36.633 | 1099–1409 | 311 | 発表リハーサルを登録。「予定が近づいたら、リマインドもするよ。」 |
| 05-garden | 47.000 | 1410–1758 | 349 | 箱庭。最初の15フレームはカレンダーからの円形の切り替え |
| 06-notice | 58.633 | 1759–2067 | 309 | ネムの「!」。2031〜2055付近で画面のずれを修正済み |
| 07-end | 68.933 | 2068–2279 | 212 | エンディング |

## カスタムシーンを描画する

Microsoft Edge と Windows 標準の tar を使う。以下は `video/nemu-pv` で実行する。モデルはリポジトリの Git LFS から、動きは制作時のコミットから読み込む。現在のアプリのソースには書き込まない。

```powershell
git -C ../.. lfs pull --include="app/public/models/nemu.vrm"
git -C ../.. fetch origin f51ec1270e8a861df16b3c9e7957e2fb3048ce89
node render.mjs intro 60,207
node render.mjs touch 322,439
node render.mjs calendar 180,285
```

各シーンの確認用 PNG は `out/intro`、`out/touch`、`out/calendar` に出る。番号の代わりに `all` を指定するとその区間を全て描画する。同じ番号の PNG は更新される。

- [intro.js](scenes/intro.js) と [cast.js](scenes/cast.js) が冒頭の構図と表情を決める。0〜207 を指定する。
- [stage.ts](scenes/stage.ts) と [actions.ts](scenes/actions.ts) がふれあいの動きと表情を決める。208〜761 を指定する。出力は 1088 × 872 の部分画像で、左上を本編の (464, 0) に合わせる。
- [calendar.js](scenes/calendar.js) は予定、セリフ、入力のタイミングを含む。区間内の 0〜310 を指定する。本編のフレーム番号は指定値に 1099 を足す。

描画結果は白飛び補正前の素材。使う部分を合成し、本編と明るさを合わせる。ほかの区間には PV 06 の映像を使う。全シーンの再生成や映像への自動差し替えは行わない。元のプロジェクトは [制作時の video ディレクトリ](https://github.com/p2hacks2026/pre-06/tree/f51ec1270e8a861df16b3c9e7957e2fb3048ce89/video) を参照。

## 明るさを調整し直す場合

補正前の PV 05 を使う。PV 06 に同じ補正を重ねない。MSVC の C++ ビルドツール、AVX2 対応 CPU、約 16 GB 以上の空きが必要。x64 Native Tools Command Prompt でこのディレクトリに移動し、`node regrade.mjs 1` を実行する。

[track.cpp](grade/track.cpp) で位置を追い、[grade.cpp](grade/grade.cpp) で顔と明部を補正する。[wipe.mjs](grade/wipe.mjs) が円形の切り替えを調整し、[pack.mjs](grade/pack.mjs) が音声を維持してまとめる。引数は顔の補正強度で、PV 06 の値は 1。結果は `out/regraded.mp4` に保存する。PV 05 固有のフレーム位置と MP4 構造を使うため、別の映像への適用には対応していない。

## 次の版を渡す前に

- 7 秒付近のつなぎ、14 秒付近の表情と位置、47 秒の円形の切り替え、1分07秒付近の画面ずれ、顔の明るさを通しで確認する。
- 音声を変えない編集では PV 06 の音声をコピーする。最終ファイルを `out/` に入れ、`node pv.mjs check "out/NEMU. PV 07.mp4"` で再生時間、映像形式、デコード、AAC の一致を確認する。音声を再エンコードした場合も不一致として検出する。
- [notes](notes) には PV 03 の部分合成、04 の並べ替え、05 のずれ修正の処理と 06 の検査記録を残した。過去の中間ファイルを読む参考用コードなので通常の編集では実行しない。
- 公開ブランチには変更した制作コードと手順を残す。次の編集者には必要な映像素材も別途渡す。
