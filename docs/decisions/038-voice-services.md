# 038: 声のサービスを選べるようにし、ElevenLabs 以外は同意してからつなぐ

- 日付：2026-12-12
- 決めた人：タコ山田（`noriakiumei`）。Claude のプロジェクトのスレッドで「対応するコードと入力画面だけ作って、声は用意しない。入力画面もサービスごとに項目を分ける」と決めた。どのサービスにするか・作り方の細かいところは AI が選んだ

## 決めたこと

- 設定の「声」の「声のサービスですぐ話す」で、この PC の声（Irodori）だけ・ElevenLabs・OpenAI・Google Cloud Text-to-Speech・Azure Speech から 1 つ選ぶ。入れる項目はサービスごとに分ける
  - ElevenLabs：API キー、声の ID、ネルカの声の ID（#591 のまま）
  - OpenAI：API キー、モデル（空なら `gpt-4o-mini-tts`）、声の名前、ネルカの声の名前、話し方の指示
  - Google：API キー、声の名前（`ja-JP-Neural2-B` のような名前。頭の 2 つから言語を決める）、ネルカの声の名前
  - Azure：キー、リージョン（`japaneast` など）、声の名前、ネルカの声の名前
- 声（クローンや録音）は用意しない。声の名前は使う人が入れる
- キーと項目は、サービスごとに Windows の資格情報に置く（`NEMU./ElevenLabs`・`NEMU./OpenAI`・`NEMU./Google`・`NEMU./Azure`）。選んだサービスは `NEMU./VoiceService`。ElevenLabs の名前と中身の形は #591 のままなので、保存済みのキーはそのまま使える。何も選んでいなければ ElevenLabs（キーがなければ Irodori）
- 読み上げの窓口は声のワーカー（`irodori_voice.py`）の 1 つ。サービスごとのクラス（`Cloud`・`OpenAICloud`・`GoogleCloud`・`AzureCloud`）が同じ形で音声を返し、失敗は同じ 4 種類（key・network・busy・credits）にする。失敗したら #646 と同じく、理由を設定に出して、その文から Irodori で読む
- OpenAI・Google・Azure は、AI との接続の同意（037）の対象にする。同意していなければ、キーがあってもワーカーにキーを渡さず Irodori で読み、設定に「同意していないので」と出す。同意・取り消しをしたら、すぐ動いているワーカーに渡し直す。ElevenLabs は 037 のとおり対象にしない
- 1.4 倍の速さ（`faster`）は ElevenLabs の NEMU. の声だけにかける。ほかのサービスは、そのままの速さで読む

## 理由

- 依頼は「ElevenLabs 以外の声も使えるように、コードと入力画面だけ」。よく使われていて、日本語の声があり、キーだけで REST で呼べる 3 つを選んだ
- ワーカーの中で切りかえると、録音したセリフ・覚えた音声・Irodori に戻す流れ・段階の表示を、どのサービスでも同じに使える

## まだ確かめていないこと

- 実際のキーでの読み上げ（声の品質と速さの比較は人がする）
- OpenAI のドキュメントでは、`gpt-4o-mini-tts` などの読み上げのモデルは 2027-01-06 に止まる予定。止まったら、モデルの欄に別のモデルを入れるか、Realtime API に対応する
