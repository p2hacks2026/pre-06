# NEMU. のアプリ本体

デスクトップの上に NEMU. を出す、アプリの土台（#13）。ほかの機能は、この上に作る。
入れるもの（Rust・C++ ビルドツール・Node.js）は [`docs/setup.md`](../docs/setup.md)。

## 動かす

このフォルダで実行する。

```
npm install
npm run app
```

最初の起動は Rust のビルドで数分かかる。2回目からは速い。
終わるときは、タスクトレイ（画面の右下）の NEMU. のアイコン（水色の丸。「^」の中に隠れていることがある）をクリックして「NEMU. を終了」を選ぶ。

NEMU. のモデルは `public/models/nemu.vrm` で、Git LFS でリポジトリに入っている（[`docs/decisions/009-model-in-lfs.md`](../docs/decisions/009-model-in-lfs.md)）。青い仮の体が出たら、LFS から取れていない。`git lfs install` と `git lfs pull` を実行する。

- 別の VRM を試すだけなら、起動中の NEMU. の上に VRM ファイルをドラッグ＆ドロップする（人型のキャラとして動く。次に起動すると元に戻る）。
- モデルを替えるときは、`public/models/nemu.vrm` を上書きしてコミットする（`.gitattributes` があるので、自動で LFS に入る）。
- どの VRM も、同じ背の高さにそろえて出る。コートの形（`coat_` で始まるモーフ）が入っていれば、腕に合わせて動く。顔が 2D の絵の切り替えなら、まばたきは絵を順に替える（半目の表情の名前は `sleepy`）。

## キャラを替える（#122）

タスクトレイの NEMU. のアイコン →「キャラを替える」→「NEMU.」「仮の体」「スライム」を選ぶ。選んだキャラは、次に起動したときも出る。`npm run dev`（ブラウザ）では、右上のボタンか数字のキー（1：NEMU.、2：仮の体、3：スライム）。

どのキャラも同じ指示で動く。動きの進み方（いつ・どこへ・何をしているか）はアプリ側（`src/actor.ts`）が決め、見せ方はキャラの体が決める。キャラが持たない動作は、そのキャラなりの代わりの動きになる（スライムは手で押す代わりに、押す場所へ跳び乗る）。決めた理由は [`docs/decisions/010-characters.md`](../docs/decisions/010-characters.md)。

### キャラを足す

1. `src/characters/` にファイルを作り、`CharacterBody`（`src/character.ts`）の形の体を返す関数を書く。
   - 人型の VRM なら、`loadVrmBody("/models/<名前>.vrm")`（`src/characters/vrm.ts`）を呼ぶだけでよい。モデルは `public/models/` に置く。
   - 人型でないキャラは、`src/characters/slime.ts` をまねる。毎フレーム `pose(m)` で、`m`（`Motion`）の値に合わせて形を決める。使わない値は無視してよい（その動作は省略になる）。
   - 寸法を正しく返す：`height`（背の高さ）、`reach`（跳ばずに押せる高さ。0 なら押す場所まで跳び乗る）、`pressOffset`（押す部分が真ん中から右にずれている長さ）、`pointer`（「マウスカーソルになる」でカーソルにつける点）、`handHeight`（打った文字を出す高さ）。単位はメートル、原点は足もとの真ん中。
2. `src/characters/index.ts` の `CHARACTERS` に `{ id, name, create }` を足す。
3. タスクトレイに出すため、`src-tauri/src/tray.rs` の `CHARACTERS` にも同じ id と名前を足す。

## NEMU. とチャットする（#138・#139）

デスクトップ上の NEMU. を右クリックすると、NEMU. とのチャットの画面が開く。話しかけると、NEMU. の返事がチャットの画面と NEMU. の吹き出しに出る。Enter で送り、Shift＋Enter で改行。
返事を作るのは、この PC に入れてログインした AI の CLI（いまは Claude Code・Codex）。CLI は起動しっぱなしで会話を続け、返事は少しずつ出る（送るボタンが ■ のあいだは、押すと止まる）。NEMU. の記憶は頭脳を替えても残る（`src-tauri/src/memory.rs`）。どれを使うかは、右上の設定マーク（⚙）→「NEMU. の頭脳」で選ぶ。決めた理由は [`docs/decisions/012-chat-with-cli.md`](../docs/decisions/012-chat-with-cli.md)。
`npm run dev`（ブラウザ）で http://localhost:1420/settings.html を開くと、ダミーの返事（`src/chat-mock.ts`）で画面を試せる。「エラー」を含めて送ると、失敗したときの見え方になる。

## いま何をしているかを見せる（#163）

チャットの返事を考えているとき・AI に任せて作業しているときなどに、NEMU. の頭の上に印が出て、体ぜんたいがゆれる（考え中「…」・作業中「⚙」・確認待ち「？」・できた「✓」・困った「💦」）。NEMU. にカーソルを重ねると、印の右にひとことが出る。できた・困ったは、しばらくすると消える。歩く・押すなどの動きのあいだは、ゆれを止める。
タスクトレイの「動きを見る」→「状態：◯◯」で1つずつ出せる。ブラウザ（`npm run dev`）では K のキーか「状態」のボタンで順に出る。
## NEMU. から話しかける：ルーティン（#162）

決めた時刻（毎日 9:00 など）や、しばらく話していないとき（60 分など）に、NEMU. がチャットの頭脳に話題を考えさせ、頭に「！」を出す。「！」の出ている NEMU. をクリックすると、ひとことを吹き出しで話し、チャットの記録にも残る。チャットと同じ会話なので、チャットで返事をすると話の続きになる。
ルーティンは設定画面（⚙）の「ルーティン」で足す・消す・オンオフでき、「いま試す」で時刻を待たずに試せる。タスクトレイの「ルーティンを試す（「！」を出す）」でも、オンの最初のルーティンをすぐ出せる。一覧はアプリのデータのフォルダの `routines.json` に残る。
ブラウザ（`npm run dev`）では、開発者ツールで `nemu.send({ type: "notice", on: true })` と送ると「！」の見た目を確かめられる。

## チャットから AI に任せる・取り消せない操作の前に確認する（#164）

チャットで PC の操作がいる頼みごと（「MusicBee で曲をかけて」など）をすると、チャットの頭脳が自分で判断して、PC の操作を任せる（道具 `use_pc`、`memory.rs`。#187 で 🖐 のボタンをやめた）。終わったら NEMU. の頭に「！」が出て、クリックすると結果を話し、チャットにも残る。
送信・購入・削除・投稿のような取り消せない操作の前は、NEMU. が「？」になって「押していい？」と聞き、チャットのウィンドウに OK／やめる のカードが出る。OK が出るまで押さない（3 分たつか、NEMU. をクリックしたら、やめる）。取り消せないかは、AI の申告（道具の `irreversible`）と、押す先の名前（`confirm.rs` のことば）で見る。
設定画面の「AI に任せる」→「全部任せる（フルアクセスモード）」をオンにすると、聞かずに進む。ブラウザ（`npm run dev`）では、「送って」などをふくむことばを送ると、確認のカードの見た目を試せる。

## サブスクにつないだコネクタを使う（#183）

チャットの頭脳（Claude Code）は、使う人がサブスクにつないだコネクタ（claude.ai で足した Gmail・Google カレンダー・GitHub など）と、`claude mcp add` で足した MCP サーバーをそのまま使う（`--strict-mcp-config` を付けずに起動する）。
道具を使う前に Claude Code が NEMU. に許可を聞いてくる（`--permission-prompt-tool stdio` の `can_use_tool`）。名前が get・list・search などで始まる読むだけの道具は許し、それ以外は #164 の確認カードで聞く。ルーティンの中では読むだけの道具しか許さない（`chat.rs` の `tool_allowed`、`confirm.rs` の `looks_read_only`）。
ルーティンの「ときどき見回る」は、決めた分ごとにコネクタで調べ、知らせることがあるときだけ「！」を出す（頭脳が `NONE` と答えたら出さない。前に知らせたことは頭脳に渡して繰り返させない）。はじめは「予定の前」（10 分ごと）と「新着メール」（15 分ごと）があり、どちらもオフ。
Codex（app-server）がコネクタを使えるかは、まだ確かめていない。

## 任せているあいだも PC を使う・全部のアプリを触る（#187）

「裏操作モード」（設定画面の「AI に任せる」か、トレイの「AI に任せる」のメニュー。はじめはオン）で、操作のしかたと NEMU. の動きが変わる。

| | 操作のしかた | NEMU. の動き |
| --- | --- | --- |
| 裏操作モード オン | 本物のマウス・キーボードを使わない。専用の Chrome は Chrome DevTools Protocol（`cdp.rs`）、ほかのアプリは UI Automation のパターン（`screen.rs`）。任せているあいだも PC を使える | その場で、体の前に浮かぶ透明なパネルを指でちょんちょん押す（`src/panel.ts`）。画面の右下に作業中の画面が出る |
| 裏操作モード オフ | 本物のマウスで押し、本物のホイールでスクロールする（押せなければ裏で）。文字は日本語入力に左右されないよう裏で入れる | 押す場所まで歩いて、全身で押す・打つ・スクロールする |
| NEMU. を隠している（トレイの「NEMU. を隠す」）・全画面のアプリが前にある | いつも裏操作モード オンと同じ | 見えない |

AI ははじめにどのウィンドウも選んでいない。`list_windows` で開いているウィンドウを見て、頼みごとに合うアプリを `read_screen` の `window` で選ぶ（なければ `open_app` でスタートメニューから開く）。0 番の NEMU. 専用の Chrome は、Web を使うときに選ぶと開く。画面の一覧にほとんど何も出ないアプリ（MusicBee など）は、`press_key` のキー（再生・次の曲・音量のメディアキー、ショートカット）で操作する。設定画面の「触らせないアプリ」に実行ファイルの名前（`chrome.exe` など）を1行ずつ書くと、そのアプリは一覧に出さず、読ませも操作させもしない。
作業中の画面（フォーカスは取らない）は、専用の Chrome なら 1 秒ほどごとの画面と最後に押した場所、ほかのアプリなら名前とタイトルを出す。「代わりにやる」を押すと AI が止まり、その Chrome が前に出る。
ブラウザ（`npm run dev`）では、O のキーか「パネル」のボタンでパネルの動きを、http://localhost:1420/preview.html で作業中の画面の見た目を試せる。トレイの「動きを見る」→「透明なパネルを押す」でも出せる。

## 動きを1つずつ見る（#26）

チャットの画面の右上の設定マーク（⚙）を押すと設定画面になる。「NEMU. の動き」「マウスとあそぶ」のボタンからデスクトップ上の NEMU. を動かせる。左上の「‹」でチャットに戻る。
ウィンドウの右下のつまみをドラッグすると大きさを変えられる。幅が狭くなるとボタンの列数が減る。

タスクトレイの NEMU. のアイコン →「動きを見る」→「歩く」「ジャンプする」「画面の中を移動する」「しゃがむ」「ポチ（クリック）」「スクロール」「タイピング」を選ぶ。「歩く」は、選ぶたびに画面の左と右へ交互に歩く。「画面の中を移動する」は、選ぶたびに画面の中の3か所と床を順に跳び移る。

NEMU. はマウスでドラッグして、好きな場所に置ける（はなした高さに立つ。床の近くなら床に下りる）。動かさずに離すとクリック。

Ctrl を押しながら NEMU. を左右にドラッグすると、3D のソフトでモデルを回すように NEMU. を回せる（#170。右へ動かすと正面が右へ回る。300 ピクセルで 1 周）。回した向きはそのまま残り、Ctrl＋クリックか、NEMU. が自分で動き出したとき（歩く・押す・跳ぶ・よけるなど）に正面へ戻る。つかんで動かすだけなら回したまま。

マウスとのかかわり方（#15）も、同じメニューの「マウスを追いかける」（カーソルの下へ歩き、カーソルを見る）と「マウスカーソルになる」（カーソルのところへ浮かび、指先をカーソルにつけていっしょに動く。そのあいだ NEMU. の上でもクリックは下に通る）で試せる。「マウスとあそぶのをやめる」で戻る。

`npm run dev`（ブラウザ）では、右上のボタンか、キー（W：歩く、G：画面の中を移動する、J：ジャンプ、C：しゃがむ、P：ポチ、S：スクロール、T：タイピング、F：追いかける、M：カーソルになる。もう一度押すとやめる）で出せる。

## 確かめること

| 試すこと | 期待すること |
| --- | --- |
| 起動する | デスクトップの右下、タスクバーの上に NEMU. が立つ |
| NEMU. の外をクリックする | 下のアプリ（デスクトップやブラウザ）が反応する |
| NEMU. をクリックする | NEMU. がはねて「！」が出る。使っていたアプリのフォーカスは外れない |
| NEMU. をドラッグして離す | つかまれて腕を上げ、離した場所に立つ。ドラッグ中に NEMU. からマウスが外れても、ついてくる |
| Ctrl を押しながら NEMU. を左右にドラッグする | NEMU. がその場で左右に回る。NEMU. からマウスが外れても回し続けられる。Ctrl＋クリックで正面に戻る |
| Windows の設定で拡大率を 100%・125%・150% にして、起動し直す | 上の3つがずれない（表示の「拡大率」が変わる） |
| しばらく NEMU. の上と外をマウスで行き来する | 透明な部分が黒くならない |
| NEMU. を出したまま、ほかのアプリの通知を受ける | 通知のバナーが出る |
| タスクトレイのアイコンから「NEMU. を終了」を選ぶ | NEMU. が消える |

`npm run app` と `npm run dev` のときは、NEMU. の左下（小さいウィンドウのときは左上）に「NEMU. の上／外」、切り替えた回数、拡大率、fps が出る。

ウィンドウの形を比べたいときは、試作と同じ小さいウィンドウでも起動できる（PowerShell）。

```
$env:NEMU_WINDOW = "small"; npm run app
```

## AI に任せる（#14）

タスクトレイの NEMU. のアイコン →「AI に任せる」→「Claude Code：…」か「Codex：…」を選ぶ。Chrome と、選んだ AI の CLI（`claude` か `codex`）が要る。CLI は自分のアカウントでログインしておく（`claude` を一度起動してログイン、`codex login`）。

1. NEMU. が別のプロフィールで Chrome を開き、AI（`claude -p` か `codex exec`）を起動する
2. AI が Chrome の画面を読み（UI Automation の一覧）、次に押すもの・入れる文字を決めて、NEMU.の手のパーツの道具を呼ぶ
3. 呼ばれるたびに、NEMU. が押す場所の真下まで歩き、手を伸ばして（届かなければジャンプして）押す。文字はタイピングの動きをしながら入れる。押す前に使う人には聞かない
4. AI は押したあとに画面を読み直して、次を決める。終わったら、AI の答えを NEMU. が言う

止めたいときは、NEMU. をクリックするか、メニューの「AI を止める」。長い頼みごとでも続けるが、AI が 5 分のあいだ何もしなくなったら（固まったとみなして）自分でやめる。
道具の呼び出しとかかった時間、AI に返した画面の一覧は `%TEMP%\nemu-ai-<時刻>.log` に残る（AI の CLI のエラーも、終わったあとにここに足す）。NEMU.の手のパーツのつくりは [`docs/decisions/011-ai-hand-mcp.md`](../docs/decisions/011-ai-hand-mcp.md)。

## 操作のデモ（#96）

タスクトレイの NEMU. のアイコン →「デモ：Chrome で「明日の天気」を調べる」を選ぶ。Chrome（インストール済みのもの）が要る。AI は使わず、操作の中身は決まっている。

1. NEMU. が別のプロフィールで Chrome を開き、「新しいタブ」ボタンの場所を先に取って、その真下まで歩く
2. NEMU. が手を伸ばし、届かない高さならジャンプして押す。押すあいだ、クリックは Chrome に通る
3. 次はアドレスバーで同じことをして、「明日の天気」を入れて検索する。検索の結果が出たかまで確かめる

押す場所の取り方と押し方は [`docs/decisions/007-press-with-ui-automation.md`](../docs/decisions/007-press-with-ui-automation.md)。

## Rust なしで、フロントエンドだけ見る

```
npm install
npm run dev
```

http://localhost:1420 を Chrome で開く。3D・動き・吹き出しは確かめられる（クリックを下に通すのは Tauri のときだけ）。バックエンドは、ダミー（`src/backend-mock.ts`）が代わりに返事をする。

## 体に指示を送って試す

開発者ツールのコンソールから、体に指示を直接送れる（`npm run app` のときは、Shift キーを押しながら NEMU. を右クリック →「開発者ツールで調査する」で開く）。

```js
nemu.send({ type: "say", text: "やあ", emotion: "happy" });
nemu.send({ type: "walkTo", x: 300, y: 200 });
nemu.send({ type: "moveTo", x: 500, y: 400 }); // 足もとが (500, 400) になる場所へ跳び移る
nemu.send({ type: "jump" });
nemu.send({ type: "crouch", seconds: 3 });
nemu.send({ type: "tap", x: 300, y: 200 }); // (300, 200) へすばやく手を出す（場所を省くと体の前）。押した場所（省いたときは指先）に波紋が出る
nemu.send({ type: "scroll", direction: "down", seconds: 2 });
nemu.send({ type: "followCursor", mode: "chase" }); // "become"・"off"
nemu.send({ type: "typeText", text: "明日の天気", x: 500 }); // x の真下まで歩いてから打つ。手もとに打った文字が出る
nemu.send({ type: "pressAt", id: 1, x: 300, y: 40 }); // (300, 40) まで歩いて、ジャンプして押す（本当にはクリックしない）
nemu.send({ type: "pressAt", x: 300, y: 40, style: "stretch" }); // 後ろを向いて背伸びし、届かないのでジャンプして押す（"leap" なら最初から大ジャンプ）。跳ばなくても届く高さなら、ふつうに押す
nemu.send({ type: "pressSample", style: "stretch" }); // 見本：いま立っているところから手が届かない高さを、style の動きで押す（トレイの「動きを見る」と同じ）
nemu.send({ type: "setCharacter", character: "slime" }); // キャラを替える（"nemu"・"dummy"・"slime"）
nemu.send({ type: "setShadow", on: false }); // 影を消す（true でつける）
```

## ファイルの場所

| 場所 | 中身 |
| --- | --- |
| `src/main.ts` | 入口。部品をつなぎ、バックエンドからの指示を体に渡す。キャラの切り替え |
| `src/stage.ts` | 舞台。NEMU. についていく透明なキャンバス、カメラ、画面の位置と 3D の位置の対応 |
| `src/actor.ts` | アプリ側の共通の口。指示を受け取り、立つ場所・動きの進み方を決めて、キャラの体に渡す |
| `src/character.ts` | キャラの決まり（キャラの体の形 `CharacterBody`、毎フレーム渡す `Motion`） |
| `src/characters/index.ts` | キャラの一覧 |
| `src/characters/humanoid.ts` | 人型のキャラの体。`Motion` を骨の角度にする |
| `src/characters/motion.ts` | 人型の動きの部品（骨の名前と決まり、ひざを曲げる、歩く）。作り方は [`docs/decisions/008-motion-by-code.md`](../docs/decisions/008-motion-by-code.md) |
| `src/characters/vrm.ts` | VRM のキャラ。読み込み、背の高さをそろえる、表情・まばたき、髪や服のゆれ |
| `src/characters/coat.ts` | NEMU. のコートの形を、腕の上げ方に合わせて変える |
| `src/characters/placeholder.ts` | 仮の体（VRM と同じ骨を持つ）。VRM を読めないときも、これが出る |
| `src/characters/slime.ts` | スライム。骨も手足もないキャラの例 |
| `src/motion-demo.ts` | 動きを1つずつ出すデモのボタンとキー（ブラウザのとき） |
| `src/shadow.ts` | 影。キャラの形の影を、うしろのデスクトップに落とす（オンオフはトレイと設定画面） |
| `src/agent-state.ts` | 頭の上の、いま何をしているかの印（#163） |
| `src/bubble.ts` | 吹き出しと、頭の上の「！」 |
| `settings.html`・`src/settings.ts` | 右クリックで開くウィンドウ。チャットの画面と設定の画面 |
| `src/chat.ts`・`src/chat-mock.ts` | チャットの画面。ブラウザのときはダミーの返事 |
| `src/routine.ts` | 設定画面の「ルーティン」。ブラウザのときは localStorage に残す |
| `src/click-through.ts` | マウスが NEMU. の上にあるときだけ、クリックを受け取る |
| `src/messages.ts` | 体とバックエンドのあいだのメッセージの形 |
| `src/backend*.ts` | バックエンドとのつなぎ。Tauri のときは Rust、ブラウザのときはダミー |
| `src-tauri/src/lib.rs` | Rust の入口 |
| `src-tauri/src/stage.rs` | ウィンドウの置き方、床の高さ |
| `src-tauri/src/cursor.rs` | マウスの位置をフロントエンドに送る |
| `src-tauri/src/messages.rs` | メッセージの形（`src/messages.ts` と同じ） |
| `src-tauri/src/brain.rs` | 頭。体で起きたことを受け取り、次の指示を決める |
| `src-tauri/src/ai.rs` | AI に任せる。AI の CLI を起動し、呼ばれた道具を行い、時間をログに残す |
| `src-tauri/src/confirm.rs` | 取り消せない操作の前の確認（#164）と、フルアクセスモード。コネクタの道具が読むだけかの見分け（#183） |
| `src-tauri/src/hand.rs` | NEMU.の手のパーツの MCP サーバー（AI が呼ぶ道具：画面を読む・押す・文字を入れる・スクロール。操作のあとの画面と、NEMU. が言うセリフもいっしょに） |
| `src-tauri/src/screen.rs` | NEMU.の手のパーツの Windows 部分。ウィンドウの画面を UI Automation で読み、CDP・UI Automation のパターンで操作する（できないときだけマウスとキーボード） |
| `src-tauri/src/cdp.rs` | 専用の Chrome を Chrome DevTools Protocol で操作する（押す・入れる・スクロール・画面を撮る。#187） |
| `src-tauri/src/preview.rs`・`preview.html`・`src/preview.ts` | 作業中の画面の小さなウィンドウと「代わりにやる」（#187） |
| `src/panel.ts` | 裏操作モードで NEMU. の体の前に浮かぶ透明なパネル（#187） |
| `src-tauri/src/perform.rs` | 操作を体で演じる（真下まで歩く → 手を伸ばして押す、打つ、スクロール）。AI とデモが使う |
| `src-tauri/src/demo.rs` | 操作のデモ。押す場所を先に取る → 歩く → 押す |
| `src-tauri/src/chrome.rs`・`src-tauri/scripts/chrome.ps1` | 専用の Chrome を開く。デモの押す場所を UI Automation で探して押す |
| `src-tauri/src/chat.rs` | チャットの返事。AI の CLI を起動しっぱなしにして、NEMU. として答えさせる |
| `src-tauri/src/memory.rs` | NEMU. の記憶。CLI によらない記憶を、MCP サーバー（`remember`・`recall`）として出す |
| `src-tauri/src/routine.rs` | ルーティン。時刻やきっかけで頭脳に話題を考えさせ、「！」を出す。クリックされたら話す |
| `src-tauri/src/tray.rs` | タスクトレイのアイコン、AI に任せる、ルーティンを試す、デモの開始、動きを1つずつ出す、キャラを替える、影をつける、終了 |

決めたことと理由は、[`docs/decisions/`](../docs/decisions/) の 003（置き場所）・004（ウィンドウの形）・005（メッセージの形）・007（押す場所の取り方と押し方）・010（キャラの差し替え）・011（NEMU.の手のパーツ）。

## 足すときに気をつけること

- メッセージの種類を足すときは、`src/messages.ts`・`src-tauri/src/messages.rs` と、受け取る側（`src/main.ts` の `handle`、`src-tauri/src/brain.rs`、`src/backend-mock.ts`）を一緒に直す。
- フロントエンドから呼ぶ Rust のコマンドを足すときは、`src-tauri/src/lib.rs`・`src-tauri/build.rs`・`src-tauri/capabilities/default.json`（設定画面から呼ぶものは `settings.json`）の3か所に足す。足さないと、呼んだときに「許可されていない」のエラーになる。
- 3D が描かれるのは、NEMU. のまわりのキャンバス（`src/stage.ts` の `VIEW_WIDTH`×`VIEW_HEIGHT`）の中だけ。体から大きくはみ出すもの（遠くまで伸ばす手、離れた場所に出す効果）を足すときは、この大きさを広げる。吹き出しのような HTML の部品は、ウィンドウのどこにでも出せる。
- 拡大率や解像度を変えたら、NEMU. を起動し直す（動いたまま追いかける処理は入れていない）。
