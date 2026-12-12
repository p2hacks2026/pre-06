# NEMU. の声

NEMU.（ネム）のチャットの返事を、[Irodori-TTS](https://github.com/Aratako/Irodori-TTS) で読み上げます（#343）。声は Irodori で作った候補の「音声14」です。文も音声も、この PC の外に出しません。吹き出しのひとこと（PC を操作しているときのつぶやきなど）は読みません（#610 で、声を出すのはチャットの返事だけにした）。

Irodori の環境がない PC では、声は出ません（吹き出しとチャットは、今までどおり文字で出ます）。

## しくみ

- `app/src/voice.ts`（頼む側と、設定の「声」のタブ）→ `app/src-tauri/src/voice.rs`（ワーカーを 1 つ動かす）→ `app/src-tauri/voice/irodori_voice.py`（声を作って鳴らす）。
- **録音したセリフ**：`app/src-tauri/voice/presets.json` にある文は、同じフォルダの音声をそのまま鳴らす。モデルを読み込まないので、すぐ鳴る。よく出るセリフは、ここに足す。
- **ほかの文**：Irodori-TTS v5 Small の MF 版（少ない計算で作れる版）が `hf-cache` にあればそれで、なければ v5 Small で作る。NVIDIA の GPU と CUDA 版の PyTorch があれば GPU、なければ CPU で動く（`NEMU_VOICE_DEVICE` で選べる）。メモリが 6 GB 以上の GPU がある PC では、アプリの起動のときにモデルの用意を始め、15 分使わなければ降ろす。それ以外の PC では、はじめて使うときに読み込み、3 分で降ろす（4 GB の GPU では、読み込んだままだと空きが 190 MiB ほどしか残らない）。GPU のメモリが 6 GB より少なければ、最後の音にするところは CPU で行う。
- チャットは、使う人が送ったときにモデルの用意を始め、返事が文の区切りまで届いたところから順に作る。グループチャットでは、発言を順に読む。ネルカの返事は、ネルカの声（ElevenLabs）があるときだけ読む（#610）。
- チャットの返事は、吹き出しにも出るが、読むのはチャットの側で 1 回だけ（`chatReply`）。吹き出しで省いた続きも読む。
- 吹き出しの声は、15 秒以内に鳴らせなければあきらめる（遅れて鳴ると、場面と合わないため）。
- 作った音声は、ワーカーのメモリに 8 MiB まで覚える。チャットの記録を消すと、これも消える。ファイルには残さない。

## 声で話しかけたとき（#595）

声のキー（#569）で話しかけると、返事を待つあいだの無音を短くするため、次のことをする。

- 返事を待つあいだの相づち（「んー……ちょっと考えてる。」）は鳴らさない。話しかけるたびに鳴るのをやめた（2026-12-12、タコ山田さん「話しかけるたびに、「ちょっと考える」っていうのを直す」）
- 頭脳への頼みに「話し言葉で短く。最初の一文はとくに短く」と添える（`VOICE_HINT`）。チャットの画面と記録は、話した文のまま
- NEMU. が話している途中で声のキーを押すと、読み上げを止めて聞く
- 設定の「デバッグ」の「声の段階を出す」をオンにすると、NEMU. の足もとに「聞いている → 文字にしている → 返事を考え中 → 声を作っている → 読み上げ中」と、それぞれにかかった秒数が出る。「声を作っている」には ElevenLabs か Irodori かが付き、ElevenLabs に失敗して Irodori で読むときは「ElevenLabs 失敗：キー・声の ID・モデルの設定（401 missing_permissions）」のように理由が出る（キーは出さない。`voice.rs` の `stage`。声のワーカーは標準出力に `{"stage": …}` を書く）

## ほかの声のサービス

設定の「声」の「声のサービスですぐ話す」で、ElevenLabs のほかに OpenAI・Google Cloud Text-to-Speech・Azure Speech を選べる。入れる項目はサービスごとに分かれている（くわしくは [038](decisions/038-voice-services.md)）。声は用意していないので、声の名前は自分で入れる。

- OpenAI・Google・Azure は、AI との接続に同意するまでつながず、この PC の声で読む（設定の欄にそう出る）
- 失敗したときの扱い（理由を設定に出す、その文から Irodori で読む、キーが違うときだけ吹き出しで 1 回知らせる）は、下の ElevenLabs と同じ。デバッグの段階の表示は「声を作っている（OpenAI）」「Azure 失敗：…」のようにサービスの名前が付く
- 1.4 倍の速さにするのは ElevenLabs の NEMU. の声だけ
- キーは Windows の資格情報の「NEMU./OpenAI」「NEMU./Google」「NEMU./Azure」に、選んだサービスは「NEMU./VoiceService」に置く

## ElevenLabs ですぐ話す（#591）

設定の「声」のタブの「声のサービスですぐ話す」で ElevenLabs を選び、API キーと声の ID（Voice ID）を入れると、録音にない文を ElevenLabs の Eleven v4 Turbo（`eleven_v4_turbo`）で読む（#610 で Flash v2.5 から変えた）。失敗したときは、その文から Irodori で読む。くわしくは [034](decisions/034-elevenlabs-voice.md)。

- API キーは、ElevenLabs のサイトの「Developers」→「API Keys」で作る。声の ID は「Voices」で声を選ぶと出る。声の ID を入れなければ、NEMU. の声（`dDJKwqbMTcVaveToxEwj`。Irodori の声の3分の見本から作ったクローン）を使う。前の既定の声の ID（`wW8KIEcuJe4vydoWAPay` と `MhrDlQMNapfxJL7Fwopy`）が保存されていても、今の既定の声に読み替える。NEMU. の ElevenLabs の声は、高さを変えずに 1.4 倍の速さにして鳴らす（`faster`。WSOLA という、声の短い切れはしを形の合うところでつなぐ方式。v4 には速さの設定がなく、`[早口で]` のタグでは 4% しか速くならなかった。タコ山田さんが選び、のちに「発声速度はもとの1.4倍」）。安定性は 0.7 にして息や揺れを減らす。前はアプリで高さを上げ、こもらせ、息を消していたが、高さを変える処理で機械っぽい響きになり、息を消す処理が小さい声まで消して途切れたので外した（2026-12-12）。この声はチームの ElevenLabs のアカウントにあるので、ほかのアカウントのキーでは使えない（そのときは自分の声の ID を入れる）
- ElevenLabs で読めなかったときは、設定の「声のサービスですぐ話す」の欄に、理由（キー・声の ID が違う、つながらない、混んでいる、使える量の超過）と、この PC の声で話していることを出す。キー・声の ID が違うときだけ、NEMU. が吹き出しで 1 回だけ知らせる（保存し直すまでくり返さない）。読めるようになったら消える。返事を読むたびに保存してあるキーと声をワーカーに渡し直すので、一度失敗しても次の返事からまた試す（声のワーカーは標準出力に `{"cloud": {"failed": …, "reason": …}}` を書く。キーは入れない）
- キーと声の ID は Windows の資格情報（資格情報マネージャーの「NEMU./ElevenLabs」）に置く。リポジトリ・ログ・ビルドには入れない
- ネルカの返事は「ネルカの声の ID」の声で読む（入れなければ `eymz1ANTJnON6eFsgi2l`）。落ち着いた話し方は、文の頭に付ける音声タグ `[calm]` で出す。v4 には速さの設定がないので、NEMU. の話し方も音声タグで出す。NEMU. のセリフは、読点・句点などで区切った節ごとに `[sleepy]` を付け、文の頭だけ `[眠たそうな声]` も付ける。2節目からは、3割ほどの節に `[眠そうな様子で]` も付ける。NEMU. に使うタグはこの3つだけ（`nemu_tagged`）。ネルカには Irodori の声がないので、ElevenLabs が使えないときは読まない
- 声のワーカーは Irodori の環境がある PC でしか動かない（Irodori のない PC では ElevenLabs も使えない）
- `NEMU_VOICE_TIMING=1` を付けて起動すると、`voice.log` に `"source": "cloud"` の秒数が出る

## Irodori の環境を入れる

環境変数 `NEMU_IRODORI_HOME` のフォルダか、`%APPDATA%\dev.oyasumidopatec.nemu\irodori` に、次のものを置く。

| 場所 | 中身 |
| --- | --- |
| `env\Scripts\python.exe`（`venv` でもよい） | Python 3.12 の仮想環境（PyTorch と Irodori-TTS の依存） |
| `src\irodori_tts\` | Irodori-TTS のソース |
| `hf-cache\` | Hugging Face のキャッシュ（Irodori-TTS v5 Small MF か v5 Small・Semantic DACVAE・SilentCipher） |

モデルだけで約 4.8 GB のディスクを使い、動いているあいだは約 5 GB のメモリを使う。

## 速さ（CPU だけの PC）

2026-12-10、Core i5-1335U・メモリ 16 GB の PC で、文字を出してから音が鳴りはじめるまでを測った。

| 場合 | 秒 |
| --- | ---: |
| 録音したセリフ | 0.4〜0.5 |
| 一度読んだ文 | 0.4 |
| はじめての短い文（モデルを読み込み済み） | 47 |
| はじめての短い文（モデルの読み込みから） | 134 |
| はじめての 3 文のチャット（届いた文から順に） | 34（文の間に約 24 秒の無音が 2 回） |

別の PC（Ryzen 5 4600H・GTX 1650 Ti 4 GB）で、音声 2.36 秒の文を作る時間（2026-12-11。同じ文を続けて作ったとき）：

| モデル | 動かすところ | 読み込み（秒） | 1 回目（秒） | 2 回目から（秒） |
| --- | --- | ---: | ---: | ---: |
| v5 Small MF（4 ステップ） | GPU、最後だけ CPU | 35 | 4.7 | 3.0〜3.1 |
| v5 Small MF（4 ステップ） | CPU だけ | 33 | 11.7 | 4.7〜4.9 |
| v5 Small（20 ステップ） | GPU、最後だけ CPU | 57 | 10.9 | 4.8〜5.1 |
| v5 Small（4 ステップ） | CPU だけ | — | 15.3 | 12.0〜12.2 |

いちばん速い MF 版を入れるのがおすすめ。GPU のメモリは最大で約 2.4 GB を使う。

セリフの録音を足すときは、Irodori の環境のある PC で `tools/voice/record.py` を動かす（`tools/voice/lines.json` の文を録音し、`presets.json` に足す）。

`voice.log` の「ckpt path or config path does not exist! Downloading …」は、いつも出る（ダウンロードはせず、`hf-cache` のものを使う）。

うまくいかないときは、`%LOCALAPPDATA%\dev.oyasumidopatec.nemu\voice.log` を見る。`NEMU_VOICE_TIMING=1` を付けて起動すると、段階ごとの秒数が出る。
