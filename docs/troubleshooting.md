# ハマりどころ

新しいものを上に書く。直してもう起きなくなったもの、コードを見れば分かるようになったものは消す。

## Rust を入れた直後、`cargo`・`rustc` が見つからない

- 起きたこと：`winget` で Rust を入れた直後、そのとき開いていたターミナルで `cargo` と `rustc` が見つからなかった。
- 原因：Rust は `%USERPROFILE%\.cargo\bin` に入る。そこへの PATH は、入れたあとに開いたターミナルにしか効かない。
- 解決方法：ターミナル（VS Code も）を開き直す。開き直せないときは、そのターミナル（PowerShell）で `$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"` を実行する。
- 関連 Issue / PR：[#13](https://github.com/p2hacks2026/pre-06/issues/13)

## 書き方

### （症状を一言で）

- 起きたこと：
- 原因：
- 解決方法：
- 関連 Issue / PR：
