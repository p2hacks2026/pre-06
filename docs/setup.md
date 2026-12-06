# 開発環境のセットアップ

アカウント・AI・Google Drive・Discord の準備は、Google ドライブの [オンボーディング（環境構築）](https://docs.google.com/document/d/1jLe_ruW2LBqkQz65b_q1X2vk4htblE3KC_srrVf6pqE/edit) の手順で行う。このファイルには、このリポジトリで開発するための手順だけを書く。

## 全員共通

1. Git をインストールする
2. VS Code をインストールする
3. このリポジトリを clone する

   ```bash
   git clone https://github.com/p2hacks2026/pre-06
   ```

4. 使う AI エージェントに、レビュー依頼ボット NEMU の URL（[オンボーディング資料](https://docs.google.com/document/d/1jLe_ruW2LBqkQz65b_q1X2vk4htblE3KC_srrVf6pqE/edit)にある）を1回登録する。登録の仕方は [NEMU の README](https://github.com/noriakiumei/OyasumiDopaTec._2026P2HACKS/blob/main/tools/review-bot/README.md)

## 技術スタック別

アプリ本体は `app/` にある（Tauri 2。フロントエンドは TypeScript、バックエンドは Rust）。

### Windows：入れるもの（1回目だけ）

PowerShell で、上から順に実行する。

```powershell
winget install --id Rustlang.Rustup --source winget --exact
```

```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools --source winget --exact --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

```powershell
winget install --id OpenJS.NodeJS.LTS --source winget --exact
```

- 1つ目は Rust、2つ目は Rust のビルドに要る C++ ビルドツール、3つ目は Node.js（22 以上。入っていれば要らない）。
- C++ ビルドツールは数 GB あり、入れるのに 10〜20 分かかる。途中で管理者の確認が出たら「はい」を押す。
- 入れ終わったら、ターミナル（VS Code も）を開き直す。開き直さないと `cargo` や `rustc` が見つからない。
- 確かめ方：`rustc -V` と `node -v` で版が出る。

### Mac：入れるもの（1回目だけ）

`xcode-select --install`（Xcode のコマンドライン道具）と、[Rust](https://www.rust-lang.org/tools/install)、Node.js（22 以上）を入れる。Mac では、まだ動かして確かめていない。

### 起動する

```bash
cd app
npm install
npm run app
```

- 最初の起動は Rust のビルドで数分かかる。2回目からは速い。
- デスクトップの右下に NEMU. が出る。終わるときは、タスクトレイの NEMU. のアイコン（水色の丸。「^」の中に隠れていることがある）をクリックして「NEMU. を終了」を選ぶ。
- 確かめることの一覧は [`app/README.md`](../app/README.md)。

### Rust を入れずに、フロントエンドだけ動かす

3D や動きを作る人は、Node.js だけで作業できる。

```bash
cd app
npm install
npm run dev
```

http://localhost:1420 を Chrome で開く。バックエンドはダミーが代わりに返事をする（クリックを下のアプリに通すところだけは、Tauri で起動したときにしか確かめられない）。
