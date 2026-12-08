# 用語辞書

認識や表記にずれがあった言葉と、チーム内で特別な意味を持つ言葉を載せます。用語の意味や表記は人が決め、誰が・いつ・どこで決めたかを記録します。

人も AI も、Issue・PR・ドキュメントを書く前にこれを読み、ここにある言葉で書きます。

- 「定義済み」と「使わない」は、人が「こう定義する」と言ったものだけを入れます。出どころの列に、誰が・いつ・どこで（リンク）決めたかを書きます。AI が自分で定義を決めることはありません。
- 「定義済み」の意味を変えるときは、出どころの列に「変更：日付、誰が、前の定義」を残します。PR のチェック（`.github/workflows/glossary-check.yml`）が、出どころのない追加・変更を止めます。
- まだ意味がそろっていない言葉は「未定義」に、資料での使われ方だけを書きます。一覧は「用語」ラベルの Issue「【用語】未定義の言葉」でも追えます。
- 同じ言葉が人によって別の意味で使われていたら、Issue のひな形「用語の食い違い」で Issue を立てます。

### 動きの名前（ani_）の決まり

- `ani_` は、コードの動き1つに当たる、単体のアニメーションだけに付けます。コードで1つの動きとして指せないものには付けません。
- 「定義済み」の ani_ の意味は人が決めます。その動きがコードのどこに当たるかは、用語辞書とは別の [`docs/motions.md`](motions.md)（動きとコードの対応）に書きます。こちらは意味ではないので、コードが変わったら AI が直します（人の記録は要りません）。ani_ を「定義済み」に足すときは、`docs/motions.md` にも行を足します。
- いくつかの動きを組み合わせたものは、新しい名前を作らず、ani_ の名前を並べて書きます（例：「下降」ではなく「ani_歩く → ani_ジャンプ（下へ）」）。組み合わせに名前が要るときは、人が決めます。
- ここにない動きの名前は、AI が作りません。新しい名前が要るときは「未定義」に足して人に聞きます。人が決めるまで、Issue や PR の本文では使わず、コードでの名前（`hop` など）で書きます。名前のない動きの一覧は `docs/motions.md` の「名前のない動き」にあります。
- チェック（`tools/glossary-check/`）が次を見ます。PR は本文・タイトルと、変えた Markdown のファイルで足した行を見て、ずれがあれば落とします。Issue は本文とタイトルを見て、ずれがあれば Issue にコメントします（「用語」ラベルの Issue は見ません）。
  - 「定義済み」にない ani_ の名前（`` ` `` で囲んだもの、ファイル名やコードの名前の一部は見ません）
  - 「使わない」の表記（「」や `` ` `` で囲んだもの、`>` で始まる引用の行は見ません）
  - 「定義済み」の ani_ がすべて `docs/motions.md` にあり、そこに書いたコードでの名前が、書いたファイルに本当にあるか（PR だけ）

## 定義済み

| 用語 | 意味・使い方 | 出どころ |
| --- | --- | --- |
| 完了条件 | Issue の作業が終わったと判断するための条件。見出しは「完了条件」にそろえる。 | タコ山田（`noriakiumei`）、2026年12月6日、[判断記録]。「『完了条件』と『チェック項目』は同じ意味。『完了条件』にそろえる。」 |
| ウィンドウ | アプリの表示領域を指すときの表記。 | タコ山田（`noriakiumei`）、2026年12月6日の[判断記録]に、別の話し合いで「『窓』ではなく『ウィンドウ』と書く」と決めたと記載。 |
| MVP／ランク S | NEMU. がデスクトップにいて、AI の PC 操作を演じる体験が成り立つための最低限の完成版。ランク S の機能を先にそろえる。 | チーム、2026年12月6日の[議事録][12/6 議事録]、[要件定義] 3章。 |
| 機能／設計 | 「機能」は何を作るか、「設計」はどう作るかを話すときに使う。 | チーム、2026年12月6日の[議事録][12/6 議事録]。 |
| NEMU.ボット | Discord のボット。 | タコ山田（`noriakiumei`）、2026年12月7日、[PR #94 のレビュー]。「新たに『NEMU.ボット』をディスコードのボットという定義で追加してほしい。」 |
| NEMU.の体パーツ | NEMU. の3Dモデル、表情、ウィンドウなどを含めたもの。 | タコ山田（`noriakiumei`）、2026年12月7日 17:51 JST、[Issue #113 のコメント](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7476791353)。「定義：体は3Dモデル、表情、ウィンドウなどを含めたもののこと」。用語名はタコ山田（`noriakiumei`）、2026年12月7日 18:03 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7477052723)。「『体』を『NEMU.の体パーツ』に変更する」 |
| NEMU. | デスクトップに出るキャラクターと、それを出すアプリ全体の名前。体パーツ・手のパーツ・声などを全部含む。 | タコ山田（`noriakiumei`）、2026年12月7日 18:08 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7477187039)。「定義はそれで適用」。変更：2026年12月8日 0:19 JST、タコ山田（`noriakiumei`）、[Issue #161 の記録](https://github.com/p2hacks2026/pre-06/issues/161#issuecomment-7486660998)。前の定義「体パーツ・手・声などを全部含む」の「手」を「手のパーツ」にした |
| NEMU.の土台 | NEMU. を透明なウィンドウでデスクトップに出し、NEMU. の外のクリックを下のアプリに通す、アプリ本体の基礎部分。ほかの機能はこの上に作る。 | タコ山田（`noriakiumei`）、2026年12月7日 18:08 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7477187039)。「定義はそれで適用」。用語名は「土台」から変更（「『土台』を『NEMU.の土台』に変更」） |
| NEMU.の手のパーツ | AI の指示を受けて、実際にマウスやキーボードを操作する部分（いまは `chrome.rs` が Chrome を押す）。見た目の手の動きとは別。 | タコ山田（`noriakiumei`）、2026年12月7日 18:08 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7477187039)。「定義はそれで適用」。用語名はタコ山田（`noriakiumei`）、2026年12月8日 0:11 JST、[Issue #161 の記録](https://github.com/p2hacks2026/pre-06/issues/161#issuecomment-7486441167)。「issue161で『手』を『NEMU.の手のパーツ』にする」 |
| ani_ポチ | NEMU. がすばやく手を出してクリックしているように見せる動き。見せるだけで、本当にはクリックしない。 | タコ山田（`noriakiumei`）、2026年12月7日 18:08 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7477187039)。「定義はそれで適用」。用語名はタコ山田（`noriakiumei`）、2026年12月8日 13:53 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「ポチ」を「ani_ポチ」に「変える」 |
| タスクトレイ | Windows の画面右下、時計の横に小さなアイコンが並ぶ場所（Windows での正式な名前は「通知領域」）。アイコンが隠れているときは「^」を押すと出てくる。NEMU. のアイコン（水色の丸）をクリックするとメニューが開き、動きを試す・デモを始める・NEMU. を終了する、などができる。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| アドレスバー | ブラウザ（Chrome など）のいちばん上にある、URL や検索する言葉を入れる入力欄。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| SmartScreen | インストーラーを開いたときに「Windows によって PC が保護されました」という青い警告を出す Windows の機能。「詳細情報」→「実行」で先に進める。くわしくは `docs/setup.md` の「PR のビルドを試す」。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_歩く | NEMU. が画面の中を歩いて移動する動き。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_ジャンプ | NEMU. がその場でジャンプする動き。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_ | 単体のアニメーションの名前の頭に付ける（例：ani_歩く、ani_ポチ）。いくつかの動きを組み合わせたもの（歩いていって手を伸ばして押す、など）には付けない。 | タコ山田（`noriakiumei`）、2026年12月8日 15:32 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508346720)。「単体のアニメーションのものをani_とつける」 |
| ani_背伸びジャンプ | 押す場所の高さに合わせて選ばれる押し方の1つ。立ったままでは手が届かない、少し高いところを押す。後ろを向き、つま先立ちを 2〜3 回くり返しても届かず、ジャンプして押す（コードでは `stretch`）。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」。変更：2026年12月8日 15:32 JST、タコ山田（`noriakiumei`）、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508346720)。前の定義の「ani_押す の押し方の1つ」を、ani_押す を消したので「押す場所の高さに合わせて選ばれる押し方の1つ」にした |
| ani_大ジャンプ | 押す場所の高さに合わせて選ばれる押し方の1つ。ani_背伸びジャンプでも届かない高いところを押す。後ろを向き、最初から大きく跳んで押す（コードでは `leap`）。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」。変更：2026年12月8日 15:32 JST、タコ山田（`noriakiumei`）、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508346720)。前の定義の「ani_押す の押し方の1つ」を、ani_押す を消したので「押す場所の高さに合わせて選ばれる押し方の1つ」にした |
| ani_しゃがんで押す | 押す場所の高さに合わせて選ばれる押し方の1つ。下ろした手より低いところを、しゃがんで押す。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」。変更：2026年12月8日 15:32 JST、タコ山田（`noriakiumei`）、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508346720)。前の定義の「ani_押す の押し方の1つ」を、ani_押す を消したので「押す場所の高さに合わせて選ばれる押し方の1つ」にした |
| ani_腹ばいで押す | 押す場所の高さに合わせて選ばれる押し方の1つ。足もとより下のところを、腹ばいになって手を下へ伸ばして押す。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」。変更：2026年12月8日 15:32 JST、タコ山田（`noriakiumei`）、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508346720)。前の定義の「ani_押す の押し方の1つ」を、ani_押す を消したので「押す場所の高さに合わせて選ばれる押し方の1つ」にした |
| ani_飛び降りて押す | 押す場所の高さに合わせて選ばれる押し方の1つ。ani_腹ばいで押すでも届かないとき、下へ降りながら押す。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」。変更：2026年12月8日 15:32 JST、タコ山田（`noriakiumei`）、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508346720)。前の定義の「ani_押す の押し方の1つ」を、ani_押す を消したので「押す場所の高さに合わせて選ばれる押し方の1つ」にした |
| ani_きょろきょろ | 指示がないあいだに、すぐに出る動き。まわりを見回す。見る側の腕で手をかざす。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_あくび | 指示がないまま 20 秒ほどたつと出る動き。ゆっくり吸う → 止まる → 速く吐く。ひじを体の近くに置いたまま口をおさえる。眠い時間帯（朝など）は増える。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_のび | 指示がないまま 20 秒ほどたつと出る動き。体をのばす。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_首回し | 指示がないまま 20 秒ほどたつと出る動き。首を回す。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_つま先トントン | 指示がないまま 20 秒ほどたつと出る動き。手を後ろで組み、つま先で床をトントンする。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_頭かき | 指示がないまま 20 秒ほどたつと出る動き。頭をかく。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_スマホ | 指示がないまま 90 秒ほどたつと出る動き。スマホを見る。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_居眠り | 指示がないまま 3 分ほどたつと出る動き。うとうとして「Zzz」が出る。眠い時間帯は早く出る。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_はっと気づく | ani_スマホ・ani_居眠りの途中にカーソルが近づいたとき、はっと気づいて戻る動き。 | タコ山田（`noriakiumei`）、2026年12月8日 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554)。「とりあえず用語定義をPRする」 |
| ani_つかまれる | 使う人がマウスで NEMU. をつかんで動かしているあいだの動き（コードでは `app/src/actor.ts` の `grab`・`dragTo`・`letGo`）。 | タコ山田（`noriakiumei`）、2026年12月8日 15:48 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508698830)。「ani_つかまれると一緒ならそれにして」 |
| ani_スクロール | NEMU. が後ろを向き、シャッターを開け閉めするように全身でスクロールしているように見せる動き。下へは頭の上でつかんでしゃがみながら引き下ろし、上へはしゃがんでつかんで立ち上がりながら押し上げる（コードでは `app/src/actor.ts` の `scroll`）。 | タコ山田（`noriakiumei`）、2026年12月8日 15:49 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508734909)。「ani_スクロールを定義で追加して。」 |

## 未定義

チームで意味がまだそろっていない言葉は、資料での使われ方を記録します。

| 用語 | 資料での使われ方 | 出どころ |
| --- | --- | --- |
| ani_立ち待ち | PR #184 で、立っているあいだ左右の足に交互に体重を乗せかえる動きの名前として使われている（AI がつけた名前。ani_体重移動と同じ動きかどうか未確認）。 | [PR #184](https://github.com/p2hacks2026/pre-06/pull/184)、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554) |
| ani_体重移動 | PR #184 で、指示がないあいだにすぐ出る、体重を左右に移す動きの名前として使われている（AI がつけた名前。ani_立ち待ちと同じ動きかどうか未確認）。 | [PR #184](https://github.com/p2hacks2026/pre-06/pull/184)、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7507975554) |

## 使わない

人も AI も、文章を書くときは次の表記にそろえます。

| 使わない表記 | 使う表記 | 出どころ |
| --- | --- | --- |
| 用語集 | 用語辞書 | タコ山田（`noriakiumei`）、2026年12月8日 15:41 JST、[Issue #113 の記録](https://github.com/p2hacks2026/pre-06/issues/113#issuecomment-7508555825)。「あと追加で「用語集」を「用語辞書」に変更」 |
| チェック項目 | 完了条件 | タコ山田（`noriakiumei`）、2026年12月6日、[判断記録]。 |
| 窓 | ウィンドウ | タコ山田（`noriakiumei`）、2026年12月6日の[判断記録]。 |

[判断記録]: https://docs.google.com/document/d/1bnnhLwjlG_re54MVZk0j093aK-yA4YNUR9-HyB6TRrI/edit
[要件定義]: https://docs.google.com/document/d/17MalGHdkl5Nn8qTqXPV_VHhoMOEcNsTKEPI5Ym7mb1A/edit
[12/6 議事録]: https://docs.google.com/document/d/1bCu1mB8Qxm-OcEjOGmZdJIIeSEKvPBGL8-63QrSDxqw/edit
[PR #94 のレビュー]: https://github.com/p2hacks2026/pre-06/pull/94#pullrequestreview-6215821527
