# ハマりどころ

新しいものを上に書く。直してもう起きなくなったもの、コードを見れば分かるようになったものは消す。

## `cargo check` が `output path is not a writable directory` で止まる

- 起きたこと：`app/src-tauri/` で `cargo check` すると、`num-traits`・`indexmap` などのビルドスクリプトが `output path is not a writable directory` で落ちた。
- 原因：`app/src-tauri/target/` の中のフォルダに、Windows の「読み取り専用」の印が付いていた。`autocfg`（いくつものクレートが使う）は、出力先のフォルダにこの印があると書けないとみなして止まる。
- 解決方法：`app/src-tauri/` の PowerShell で、`target` の中のフォルダから印を外す。
  `Get-ChildItem target -Recurse -Directory -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReadOnly } | ForEach-Object { $_.Attributes = $_.Attributes -bxor [IO.FileAttributes]::ReadOnly }`
  （`attrib -r target /s /d` では外れなかった。`target` を消してビルドし直してもよいが、時間がかかる）
- 関連 Issue / PR：[#430](https://github.com/p2hacks2026/pre-06/issues/430)

## Rust を入れた直後、`cargo`・`rustc` が見つからない

- 起きたこと：`winget` で Rust を入れた直後、そのとき開いていたターミナルで `cargo` と `rustc` が見つからなかった。
- 原因：Rust は `%USERPROFILE%\.cargo\bin` に入る。そこへの PATH は、入れたあとに開いたターミナルにしか効かない。
- 解決方法：ターミナル（VS Code も）を開き直す。開き直せないときは、そのターミナル（PowerShell）で `$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"` を実行する。
- 関連 Issue / PR：[#13](https://github.com/p2hacks2026/pre-06/issues/13)

## 音声入力のテストで「メモリが read になることはできませんでした」と出て落ちる

- 起きたこと：`cargo test --lib hear`（文字起こしのテスト）で、テスト用プログラム `nemu_lib-….exe` が「0x… の命令が 0x0000000000000018 のメモリを参照しました」のダイアログを出して落ちる。直前に `The requested API version [28] is not available ... Current ORT Version is: 1.17.1` と出る。
- 原因：Windows 11 の `C:\Windows\System32\onnxruntime.dll` は Windows 付属の古い版（1.17）。exe の隣に同梱の DLL がないと、sherpa-onnx がこちらを読み、API 28 を取れずにアクセス違反になる。
- 解決方法：`sherpa-onnx-c-api.dll` を遅延読み込みにし、`src/hear/runtime.rs` が使う前に同梱の DLL をフルパスで読み込む。古い版が読まれていたら、落ちずにエラーにする。System32 の DLL は消さない・置きかえない（Windows の機能が使っている）。
- 関連 Issue / PR：`fix/onnxruntime-dll-guard`

## Copilot キーの Windows の設定（BrandedKeyChoiceType）を書きかえられない

- 起きたこと：NEMU. の「Copilot キーを NEMU. の入力に置き換える」をオンにすると、「Windows の設定（BrandedKeyChoiceType）を変えられなかった」と出た。#652 の版では、そのせいで「同意して接続」も進まなかった。
- 原因：Windows の保護（UCPD）が、`HKCU\Software\Microsoft\Windows\Shell\BrandedKey` の `BrandedKeyChoiceType` の書きかえを、値の単位で断る（Windows 11 26H2 で確かめた）。reg.exe でも PowerShell でも、同じ値を書きなおすだけで「Access is denied」になる。キーの権限の問題ではない。
- 解決方法：保護は外さない。書けなかったら元のままにして、NEMU. が動いているあいだのキーボードのフックだけで置き換える（`app/src-tauri/src/hear/copilot_key.rs`）。同意やセットアップは止めない。
- 関連 Issue / PR：[#659](https://github.com/p2hacks2026/pre-06/pull/659)、決定 037

## 書き方

### （症状を一言で）

- 起きたこと：
- 原因：
- 解決方法：
- 関連 Issue / PR：
