# 037: AI との接続は同意してから始め、Copilot キーは Windows の設定を書きかえて置き換える

- 日付：2026-12-12
- 決めた人：タコ山田（`noriakiumei`）。Claude のプロジェクトのスレッドで、要件（同意・注意書き・確認の項目、Copilot キーの置き換え）と「Windows の設定を書きかえる」を決めた。作り方の細かいところは AI が選んだ

## 決めたこと

- **AI との接続の同意**（`app/src-tauri/src/consent.rs`・`app/src/consent.ts`）
  - 2026-12-12 変更（タコ山田）：確認はインストーラーの途中（入れ終わったあと、完了の画面の前）の 2 ページで聞く（`windows/hooks.nsh` の `NSIS_HOOK_PREFINISHPAGE`）。選んだことは `HKCU\Software\NEMU\Setup` に書き、NEMU. が次に起動したときに読んで消す。更新・おまかせ・サイレントのインストールでは出さず、まだ決めていなければ下のアプリの中の画面で聞く
  - はじめて起動したとき（インストーラーで決めていなければ）、設定のウィンドウの上にセットアップを重ね、接続先（Claude Code・Codex・Antigravity）、使うキー・ID、送るデータ（文字・写真・画面の画像。声そのものは送らない）、トークンの消費と料金の注意書き、4 つの確認を出す
  - 「同意して接続」を押すまで、AI の CLI を起こす入り口（`cli::command`）が止まる。ルーティンは黙って何もしない
  - ElevenLabs の声は同意の対象にしない（タコ山田、2026-12-12。設定の「声」で自分で API キーを入れたときだけ使う）。聞き取りのモデルのダウンロードと同期も対象にしない
  - 同意はアプリのデータの `consent.json`（版つき）に残す。文言を大きく変えたら `consent::VERSION` を上げると、もう一度聞く
  - 設定の「頭脳」の「AI との接続」で取り消せる。取り消したら、頭脳・AI の作業を止める
  - つなげなかった理由は、ElevenLabs（#646）と同じく、バックエンドが最後の失敗を覚えて設定の欄に出す（`consent::connection_failed`）
- **Copilot キーの置き換え**（`app/src-tauri/src/hear/copilot_key.rs`）
  - 初期値はオフ。セットアップか設定の「声」で選んだときだけオンにする（キーボードの動きが変わるため）
  - Windows の設定を書きかえられないとき（アクセスが拒否されたなど）は、書いた分を戻し、NEMU. が動いているあいだのフックだけで置き換えて、理由を設定の「声」に出す（同意やセットアップは止めない）
  - オンにすると、`HKCU\Software\Microsoft\Windows\Shell\BrandedKey` の `BrandedKeyChoiceType`・`AppAumid`（Windows の「Copilot キーをカスタマイズする」の値）の変える前の値を `HKCU\Software\NEMU\CopilotKey` に残してから、Copilot キーで開くアプリを NEMU.（AUMID は `tauri.conf.json` の identifier）にする
  - オフにしたら残した値に戻す。アンインストールのときは `windows/hooks.nsh` の `NSIS_HOOK_PREUNINSTALL` が同じ値から戻す。起動のたびに、選んだとおりにそろえ直す（入れ直しや落ちたあと）
  - NEMU. が動いているあいだは、#624 のキーボードのフックが先に受け取る。短く押すとチャットの入力欄、押しているあいだは声で話しかける
  - Windows から Copilot キーの有無を知る方法がないので、この PC で押されたのを見たら覚えて、見るまでは「まだ一度も押されていません。ない PC では設定からオフに」と出す（タコ山田、2026-12-12）

## 理由

- 頭脳の CLI は使う人のアカウントで動き、話しかけるたび・ルーティンのたびにトークンを使う。知らないうちに使わないように、入り口を 1 か所にまとめて止める
- Copilot キーをフックだけで受けると、NEMU. を閉じているあいだは Copilot が開く。Windows の設定を書きかえると、閉じていても Copilot は開かなくなる

## 実機で分かったこと（2026-12-12、nori2、Windows 11 26H2）

- `BrandedKeyChoiceType` は、Windows の保護（UCPD。既定のアプリなどの設定を守るドライバー）が、値の単位で書きかえを断る。キーの権限はふつうで、同じキーのほかの値は書ける。reg.exe も PowerShell も、同じ値を書きなおすだけで「Access is denied」になる
- この保護は外さない・かいくぐらない。書けなかったら控えを消して元のままにし、NEMU. が動いているあいだのフックだけで置き換える。もう同じ値なら書きにいかない（`copilot_key::put`）
- Windows の設定の画面から人が NEMU. を選べるようにするには、NEMU. を署名つきのパッケージ（MSIX）にして、Copilot キーの提供アプリとして登録する必要がある（まだしていない）

## まだ確かめていないこと

- NEMU. はパッケージ（MSIX）のアプリではない。Microsoft のドキュメントでは、Copilot キーで開けるアプリはパッケージのアプリだけなので、NEMU. を閉じているときに Copilot キーで NEMU. が開くかは分からない（開かなくても、Copilot は開かない想定）
- 書きかえた値を Windows がすぐ読むか（サインインし直しが要るか）

## 検討したほかの案

| 案 | 見送った理由 |
| --- | --- |
| フックだけ（#624 のまま） | NEMU. を閉じると Copilot が開く。人が「Windows の設定を書きかえて」と決めた |
| グループポリシー（`HKCU\Software\Policies\Microsoft\Windows\CopilotKey`） | ふつうの使う人は書きこめない。Pro 以上だけ |
| キーの割り当て（Scancode Map） | 管理者の権限と再起動が要る。Copilot キーは Win+Shift+F23 の並びで来るので 1 つのキーとして替えられない |
