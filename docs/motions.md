# 動きとコードの対応

NEMU. の動きの名前（ani_）が、コードのどこに当たり、どうすれば見られるかの一覧です。用語辞書（[`docs/glossary.md`](glossary.md)）とは別に置きます。

- 動きの名前と意味は、人が決めて用語辞書の「定義済み」に書きます。ここには意味を書きません。
- ここに書くのはコードの場所と見かたなので、コードが変わったら AI が直します。人の記録は要りません。
- 「場所」は `app/src/` の中のファイルです。
- 「見かた」の「動きを見る」は、タスクトレイの NEMU. のアイコンをクリックして出るメニューの中の「動きを見る」です。「動きを見る」の中の項目の名前には、動きの名前から ani_ を取ったものを入れます（ani_クリック なら「クリック」）。
- PR のチェック（`tools/glossary-check/code_map.py`）が、この表が用語辞書・コード・メニューの表示と合っているかを見ます。見ることは、このページのいちばん下にあります。

## 名前のある動き

| 動きの名前 | コードでの名前 | 場所 | 見かた |
| --- | --- | --- | --- |
| ani_登場 | `opening` | `main.ts` | アプリを起動する。「動きを見る」→「登場」でも出る |
| ani_退場 | `quit`（`fadeOut`） | `messages.ts`、`main.ts` | タスクトレイのメニューの「NEMU. を終了」。「動きを見る」→「退場（また出てくる）」でも出る（アプリは終わらない） |
| ani_歩く | `walkTo` | `actor.ts` | 「動きを見る」→「歩く」 |
| ani_ジャンプ | `jump` | `actor.ts` | 「動きを見る」→「ジャンプ」 |
| ani_しゃがむ | `crouch` | `actor.ts` | 「動きを見る」→「しゃがむ」 |
| ani_クリック | `tap` | `actor.ts` | 「動きを見る」→「クリック」 |
| ani_立って押す | `pressAt`（`style` なし。体に渡すのは `Motion` の `press`） | `actor.ts`、`character.ts` | 「動きを見る」→「立って押す」。AI が、立ったまま手が届く高さのところを押すときにも出る |
| ani_背伸びジャンプで押す | `pressAt` の `style` が `"stretch"`（`Leap`） | `messages.ts`、`character.ts` | 「動きを見る」→「背伸びジャンプで押す」 |
| ani_大ジャンプで押す | `pressAt` の `style` が `"leap"`（`Leap`） | `messages.ts`、`character.ts` | 「動きを見る」→「大ジャンプで押す」 |
| ani_しゃがんで押す | `Low` の `kind` が `"squat"` | `character.ts` | 「動きを見る」→「しゃがんで押す」 |
| ani_腹ばいで押す | `Low` の `kind` が `"edge"`（見本の指示 `pressLowSample` では `"prone"`） | `character.ts`、`messages.ts` | 「動きを見る」→「腹ばいで押す」 |
| ani_飛び降りて押す | `Low` の `kind` が `"drop"` | `character.ts` | 「動きを見る」→「飛び降りて押す」 |
| ani_スクロール | `scroll` | `actor.ts` | 「動きを見る」→「スクロール」 |
| ani_タイピング | `typeText`（体に渡すのは `Motion` の `typing`） | `actor.ts`、`character.ts` | 「動きを見る」→「タイピング」 |
| ani_カーソルになる | `followCursor` の `mode` が `"become"` | `messages.ts`、`actor.ts` | 「動きを見る」→「カーソルになる」 |
| ani_つかまれる | `grab`・`dragTo`・`letGo` | `actor.ts` | NEMU. をマウスでつかんで動かす。「動きを見る」→「つかまれる」でも出る |
| ani_回される | `startSpin`・`spinTo`・`endSpin` | `actor/follow.ts` | Ctrl を押しながら NEMU. を左右にドラッグする。「動きを見る」→「回される」でも出る |
| ani_はねる | `hop` | `actor.ts` | NEMU. をクリックする。「動きを見る」→「はねる」でも出る |
| ani_考え中 | `status` の `state` が `"thinking"` | `messages.ts`、`actor.ts` | 「動きを見る」→「状態：考え中」 |
| ani_作業中 | `status` の `state` が `"working"` | `messages.ts`、`actor.ts` | 「動きを見る」→「状態：作業中」 |
| ani_確認待ち | `status` の `state` が `"waiting"` | `messages.ts`、`actor.ts` | 「動きを見る」→「状態：確認待ち」 |
| ani_困った | `status` の `state` が `"trouble"` | `messages.ts`、`actor.ts` | 「動きを見る」→「状態：困った」 |
| ani_体重移動 | 小さいほうは `Motion` の `rest`。大きいほうは待機の動き（`IdleAct`）の `"shift"` | `character.ts`、`idle.ts` | 何もしないで立っていると、小さく出る。大きいほうは「動きを見る」→「待機を見る」→「体重移動」 |
| ani_きょろきょろ | 待機の動き（`IdleAct`）の `"look"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「きょろきょろ」 |
| ani_あくび | 待機の動き（`IdleAct`）の `"yawn"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「あくび」 |
| ani_のび | 待機の動き（`IdleAct`）の `"stretch"`（ani_背伸びジャンプで押す の `"stretch"` とは別） | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「のび」 |
| ani_首回し | 待機の動き（`IdleAct`）の `"neck"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「首回し」 |
| ani_つま先トントン | 待機の動き（`IdleAct`）の `"toeTap"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「つま先トントン」 |
| ani_頭かき | 待機の動き（`IdleAct`）の `"scratch"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「頭かき」 |
| ani_スマホ | 待機の動き（`IdleAct`）の `"phone"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「スマホ」 |
| ani_居眠り | 待機の動き（`IdleAct`）の `"doze"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「居眠り」 |
| ani_はっと気づく | 待機の動き（`IdleAct`）の `"startle"` | `character.ts`、`idle.ts` | 「動きを見る」→「待機を見る」→「はっと気づく」 |

## 今ある名前で書くもの

メニューや指示にはあるけれど、新しい名前を付けていないものです。同じ動きなら今ある名前を使い、組み合わせなら名前を並べて書くと、人が決めました（[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7509494025)）。Issue や PR では「書き方」の列のとおりに書きます。

| メニュー・場面 | 書き方 | コードでの名前 |
| --- | --- | --- |
| 「動きを見る」→「画面の中を移動する」 | ani_歩く → ani_ジャンプ（上へ・下へ） | `moveTo` |
| 「動きを見る」→「透明なパネルを押す（もう一度でしまう）」 | ani_クリック のくり返し | `panel` |
| 「動きを見る」→「マウスを追いかける」 | ani_歩く（カーソルの下へ歩く） | `followCursor` の `mode` が `"chase"` |
| ほかのアプリで何かをドラッグして、NEMU. に近づける（NEMU. がよける） | ani_歩く | `dodge` |
| 「動きを見る」→「状態：できた」 | ani_はねる | `status` の `state` が `"done"` |
| 頭の上に ！ の印が出るとき（NEMU. から話したいことがあるとき） | ani_はねる | `notice` |
| AI がボタンなどを押すとき（歩いていって押す） | ani_歩く → 押し方の名前（ani_立って押す・ani_背伸びジャンプで押す・ani_大ジャンプで押す・ani_しゃがんで押す・ani_腹ばいで押す・ani_飛び降りて押す のどれか） | `pressAt`・`pressForAction` |
| 場所を決めて文字を打つとき（歩いていって打つ） | ani_歩く → ani_タイピング | `typeText` |

## 名前のない動き

コードに1つの動きとしてあるのに、用語辞書の「定義済み」に名前がない動きを、ここに書きます。いまはありません。

コードに新しい動きを足したら、AI は名前を作らずに、ここへコードでの名前で足し、名前の案を用語辞書の「未定義」に足して人に聞きます。名前が決まったら「名前のある動き」に移します。

| コードでの名前 | どんな動きか |
| --- | --- |

## 動きではない指示

体への指示（`BodyCommand`）のうち、動きの名前を付けないものです。

| コードでの名前 | 何をするか |
| --- | --- |
| `say`・`saySample` | 吹き出しにセリフを出し、表情を変える |
| `release` | 押したまま待っている手を戻す合図 |
| `pressSample`・`pressLowSample` | 押し方の見本を出す（「動きを見る」から。出る動きは「名前のある動き」の押し方） |
| `sample` | ふだんは決まった場面でしか出ない動きの見本を出す（「動きを見る」と設定の画面から。出る動きは ani_はねる・ani_立って押す・ani_つかまれる・ani_回される・ani_登場・ani_退場） |
| `motionLabel` | いま動いているアニメーションの名前を、NEMU. の足もとの札に出す・消す |
| `idle` | 待機の動きを今すぐ見せる（「待機を見る」から） |
| `followCursor` の `mode` が `"off"` | マウスを追いかける・カーソルになるのをやめる |
| `status` の `state` が `"idle"` | 状態をなしに戻す |
| `setCharacter` | キャラを替える |
| `setShadow` | 影をつける・消す |

## チェックが見ること

`tools/glossary-check/code_map.py` が、PR のたびに次を見ます。合っていなければ PR のチェックが落ちます。

1. 用語辞書の「定義済み」の ani_ が、すべて「名前のある動き」にあるか。「名前のある動き」の名前が、すべて「定義済み」にあるか。
2. 表に `` ` `` で囲んで書いたコードでの名前が、コードに本当にあるか（「名前のある動き」は「場所」の列のファイルを見る）。コードの名前を変えたのに、ここを直し忘れると落ちます。
3. コードにある体への指示（`BodyCommand` の `type`）、待機の動き（`IdleAct`）、押し方（`PressStyle`、`Low` の `kind`、`LowSample`）、マウスとのかかわり方（`followCursor` の `mode`）、状態（`AgentState`）が、すべてこのページのどこかに書いてあるか。コードに動きを足したのに、ここに書き忘れると落ちます。
4. 「見かた」と「メニュー・場面」に「」で書いたメニューの項目が、タスクトレイのメニュー（`app/src-tauri/src/tray.rs`）に本当にあるか。
5. 「動きを見る」の中の項目の名前に、動きの名前から ani_ を取ったものが入っているか（設定画面の「NEMU. の動き」の同じ項目も見る）。
