# 動きとコードの対応

NEMU. の動きが、コードのどこに当たるかの一覧です。用語辞書（[`docs/glossary.md`](glossary.md)）とは別に置きます。

- 動きの名前（ani_）と意味は、人が決めて用語辞書の「定義済み」に書きます。ここには意味を書きません。
- ここはコードの場所なので、コードが変わったら AI が直します。人の記録は要りません。
- 場所はすべて `app/src/` の中です。
- PR のチェック（`tools/glossary-check/code_map.py`）が、用語辞書の「定義済み」の ani_ がすべて「名前のある動き」にあるか、2つの表に書いたコードでの名前が、書いたファイル（「名前のない動き」はかっこの中のファイル）に本当にあるかを見ます。

## 名前のある動き

| 動きの名前 | コードでの名前 | 場所 |
| --- | --- | --- |
| ani_歩く | `walkTo` | `actor.ts` |
| ani_ジャンプ | `jump` | `actor.ts` |
| ani_ポチ | `tap` | `actor.ts` |
| ani_背伸びジャンプ | `pressAt` の `style` が `"stretch"`（`Leap`） | `messages.ts`、`character.ts` |
| ani_大ジャンプ | `pressAt` の `style` が `"leap"`（`Leap`） | `messages.ts`、`character.ts` |
| ani_しゃがんで押す | `Low` の `kind` が `"squat"` | `character.ts` |
| ani_腹ばいで押す | `Low` の `kind` が `"edge"` | `character.ts` |
| ani_飛び降りて押す | `Low` の `kind` が `"drop"` | `character.ts` |
| ani_きょろきょろ | 待機の動き（`IdleAct`）の `"look"` | `character.ts`、`idle.ts` |
| ani_あくび | 待機の動き（`IdleAct`）の `"yawn"` | `character.ts`、`idle.ts` |
| ani_のび | 待機の動き（`IdleAct`）の `"stretch"`（ani_背伸びジャンプの `"stretch"` とは別） | `character.ts`、`idle.ts` |
| ani_首回し | 待機の動き（`IdleAct`）の `"neck"` | `character.ts`、`idle.ts` |
| ani_つま先トントン | 待機の動き（`IdleAct`）の `"toeTap"` | `character.ts`、`idle.ts` |
| ani_頭かき | 待機の動き（`IdleAct`）の `"scratch"` | `character.ts`、`idle.ts` |
| ani_スマホ | 待機の動き（`IdleAct`）の `"phone"` | `character.ts`、`idle.ts` |
| ani_居眠り | 待機の動き（`IdleAct`）の `"doze"` | `character.ts`、`idle.ts` |
| ani_はっと気づく | 待機の動き（`IdleAct`）の `"startle"` | `character.ts`、`idle.ts` |

## 名前のない動き

コードに1つの動きとしてあるのに、用語辞書の「定義済み」に名前がない動きです。名前は人が決めます（AI は名前を作りません）。決まるまで、Issue や PR ではコードでの名前で書きます。名前が決まったら用語辞書の「定義済み」に入れ、この表から「名前のある動き」に移します。
組み合わせ（ani_歩く のあとに何かをする、など）に見えるものは、並べ書きにするか名前を付けるかも人が決めます。

| コードでの名前 | どんな動きか |
| --- | --- |
| `rest` | 単体の動き。何もしないで立っているあいだ、左右の足に交互に体重を乗せかえる（`character.ts` の `Motion.rest`）。止まって少しすると始まり、ほかの動きが始まるとすぐやめる。PR #184 で AI がつけた名前が、用語辞書の「未定義」にある。 |
| `shift` | 単体の動き。待機の動き（`IdleAct`）の1つで、指示がないあいだにすぐ出る、体重を左右に移す動き（`character.ts`、`idle.ts`）。PR #184 で AI がつけた名前が、用語辞書の「未定義」にある。`rest` とは別の動き。 |
| `grab`・`dragTo`・`letGo` | 単体の動き。使う人がマウスで NEMU. をつかんで動かしているあいだの動き（`actor.ts`）。AI がつけた名前が、用語辞書の「未定義」にある。 |
| `scroll` | 単体の動き。後ろを向いて、シャッターを開け閉めするように全身でスクロールして見せる（`actor.ts` の `scroll`）。 |
| `hop` | 単体の動き。その場で小さくはねる（`actor.ts` の `hop`）。NEMU. をクリックしたとき、状態が「できた」になったとき、お知らせを出すときに出る。 |
| `crouch` | 単体の動き。決めた秒数しゃがんで、立ち上がる（`actor.ts` の `crouch`）。 |
| `press` | 単体の動き。立ったまま押す場所へ手を伸ばす。届かない高さなら、その差だけ跳ぶ（`character.ts` の `Motion.press`）。「歩いていって押す」組み合わせの名前は、2026年12月8日に用語辞書から消えている。 |
| `moveTo` | 画面の中の別の高さへ移る。歩いてから跳ぶ（`actor.ts` の `moveTo`）。組み合わせとして並べ書きするか、名前を付けるかも人が決める。 |
| `typeText` | 単体の動き。キーボードで打っているように手を動かす。本当には打たない（`actor.ts` の `typeText`、`character.ts` の `Motion.typing`）。 |
| `panel` | 単体の動き。体の前に透明なパネルを出して、指でちょんちょん押しつづける（`actor.ts` の `panel`）。 |
| `chase` | カーソルの下へ歩いて追いかけ、カーソルを見る（`actor.ts` の `setFollow("chase")`）。組み合わせかどうかも人が決める。 |
| `become` | 単体の動き。カーソルのところへ浮かんでいき、指先をカーソルにつけていっしょに動く（`actor.ts` の `setFollow("become")`）。 |
| `spin` | 単体の動き。使う人が Ctrl＋ドラッグで NEMU. を左右に回す（`actor.ts` の `startSpin`・`spinTo`・`endSpin`）。 |
| `dodge` | カーソルに気づいて見る → 歩いてよける → 一息つく（`actor.ts` の `dodge`）。組み合わせかどうかも人が決める。 |
| `setState` | 状態ごとに体ぜんたいをゆらす。考え中は首をかしげるように、作業中はせかせかとはねる、確認待ちはのぞきこむ、困ったはしょんぼりふるえる、できたは `hop`（`actor.ts` の `setState`）。状態ごとに別の名前にするかも人が決める。 |
