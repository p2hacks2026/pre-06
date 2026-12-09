# 箱庭の絵の作り方

箱庭（ネムとネルカの家、#383）の絵は `app/public/house/` にある。元の絵と、アプリの形に組み立てるスクリプトの使い方をここに書く。

## 道具の分け方（こうのすけ 2026/12/10）

- 家の絵（昼・夜）と、SD キャラの元イラスト（1 人 1 枚）は GPT Image（Codex CLI）で描く。
- SD キャラのポーズ違い・歩きのコマ（スプライトアニメーション）は、元イラストを参考に Nano Banana 3（Google Flow）で描く。
- レイヤー分け（キャラの手前に来る壁・家具）が要るときも Nano Banana 3 を使う。

## 元の絵

元の絵とプロンプトは [本家リポジトリ](https://github.com/noriakiumei/OyasumiDopaTec._2026P2HACKS/tree/claude/project-thread-ypab5u/_share/house) の `_share/house/` にある（ハッカソン前のリポジトリなので、絵とプロンプトだけを置いている）。

| ファイル | 道具 | 中身 |
| --- | --- | --- |
| house-day-01.png・house-night-01.png | GPT Image | 2LDK の 1 戸のアイソメトリックの断面（1536x1024、背景は透明）。夜は昼の絵の明かりだけを変えたもの |
| sd-nemu-base-01.png・sd-nelka-base-01.png | GPT Image | SD キャラの元イラスト |
| nb3/nemu-walk-fr-01.png・nemu-walk-bl-01.png | Nano Banana 3 | ネムの歩き（右手前向き・左奥向き、4 コマずつ） |
| nb3/nelka-walk-01.png | Nano Banana 3 | ネルカの歩き（上の段が右手前向き、下の段が左奥向き） |
| nb3/nemu-poses-01.png・nelka-poses-01.png | Nano Banana 3 | ポーズ 6 つ（3x2）。ネム：机・寝る・スマホ・ソファ・ごはん・ビーズクッション。ネルカ：机・寝る・料理・ごはん・注意する・ノート PC |
| nb3/house-day-occluder-mask-01.png | Nano Banana 3 | 家の絵のうち、キャラの手前に来る壁・家具をマゼンタ、ほかを白に塗り分けたマスク |

マスクは、家の絵を 16:9（1824x1026、左に 144px・上に 1px の灰色の余白）に広げてから Nano Banana 3 に渡す。Flow の出力は 16:9 なので、こうすると位置がずれない（家の絵を 3:2 のまま渡して、手前の家具だけを描き直してもらうと、位置がずれて使えなかった）。

## アプリの形に組み立てる

```sh
pip install numpy scipy pillow
python3 tools/house-art/build_assets.py <元の絵のフォルダ> app/public/house
```

元の絵のフォルダには house-day-01.png・house-night-01.png と、`nb3/` に上の Nano Banana 3 の絵を置く。出力は次のとおり。

- `house-day.webp`・`house-night.webp`：家の絵。アプリは時刻に合わせて 2 枚を混ぜる。
- `front-day.webp`・`front-night.webp`・`house.json` の `front`：マスクで切り抜いた手前の壁・家具。長い壁は たて 48px の帯に切り、かけらごとに「いちばん下の y」を奥行きにする。アプリはキャラの足もとの y と比べて、手前のものをキャラの上に描く。
- `nemu.webp`・`nelka.webp`・`house.json` の `sprites`：コマを 1 枚に詰めたもの。立っているときの高さが家の絵の中で 150px になるように縮める。

家の中の場所（机・ベッドなど）と歩く道は `app/src/house.ts` の `SPOTS`・`NODES`・`EDGES` に、家の絵のピクセルで書いてある。絵を描き直したら、ここも合わせて直す。
