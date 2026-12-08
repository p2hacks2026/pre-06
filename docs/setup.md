# 開発環境のセットアップ

アカウント・AI・Google Drive・Discord の準備は、Google ドライブの [オンボーディング（環境構築）](https://docs.google.com/document/d/1jLe_ruW2LBqkQz65b_q1X2vk4htblE3KC_srrVf6pqE/edit) の手順で行う。このファイルには、このリポジトリで開発するための手順だけを書く。

## 全員共通

1. Git をインストールする
2. VS Code をインストールする
3. このリポジトリを clone する

   ```bash
   git lfs install
   git clone https://github.com/p2hacks2026/pre-06
   ```

   - `git lfs install` は、PC ごとに1回だけ。NEMU. の3Dモデルを [Git LFS](https://git-lfs.com/) で持っているため（Windows の Git には、はじめから入っている。Mac は `brew install git-lfs` で入れる）。
   - もう clone してある人は、`git lfs install` のあと、リポジトリの中で `git lfs pull` を1回実行する。
   - しないと、`app/public/models/nemu.vrm` が小さなテキストのままになり、NEMU. の代わりに仮の体（青い体）が出る。

4. 使う AI エージェントに、NEMU.ボット（レビュー依頼のボット）の URL（[オンボーディング資料](https://docs.google.com/document/d/1jLe_ruW2LBqkQz65b_q1X2vk4htblE3KC_srrVf6pqE/edit)にある）を1回登録する。登録の仕方は [NEMU.ボットの README](https://github.com/noriakiumei/OyasumiDopaTec._2026P2HACKS/blob/main/tools/review-bot/README.md)

## 技術スタック別

アプリ本体は `app/` にある（Tauri 2。フロントエンドは TypeScript、バックエンドは Rust）。

### PR のビルドを試す（何も入れなくてよい）

`app/` が変わる PR には、GitHub Actions が Windows 用のインストーラーを作り、リポジトリの Releases にプレリリース（`pr-<番号>`）として置く。レビューするだけなら、Rust も Node.js も、GitHub のアカウントも要らない。

1. Discord の、その PR の領域（「領域:◯◯」ラベル。無ければ「その他」）のスレッドに NEMU.ボットが書いたリンク（「🧪 PR #番号 のお試し版」）を押す。リンクは `https://github.com/p2hacks2026/pre-06/releases/download/pr-<番号>/NEMU-pr<番号>-setup.exe` で、push しても変わらない。スレッドに無いときは、PR の「Checks」→「アプリのビルド」の「NEMU. を試す」から同じリンクを開ける。
2. 落ちてきた `NEMU-pr<番号>-setup.exe` を実行する。
3. 「Windows によって PC が保護されました」という青い画面が出たら、「詳細情報」→「実行」を押す。インストーラーに署名（発行元の証明）を付けていないので、この警告が出る。
4. インストーラーの画面で「次へ」→「インストール」と進め、最後に「完了」を押す。NEMU. が起動して、デスクトップの右下に立つ。

- 管理者の確認は出ない。自分のユーザーにだけ入る（`%LOCALAPPDATA%\NEMU`）。2回目からは、スタートメニューの「NEMU」で起動できる。
- 入れておけるのは1つ。別の PR のインストーラーを実行すると「既にインストールされています」と出るので、そのまま「次へ」を押す。前のものに上書きされる。
- 終わるときは、タスクトレイの NEMU. のアイコン（「^」の中に隠れていることがある）をクリックして「NEMU. を終了」を選ぶ。消すときは、Windows の「設定」→「アプリ」→「インストールされているアプリ」で「NEMU」をアンインストールする。
- 確かめることの一覧は [`app/README.md`](../app/README.md)。
- `main` の最新版は、いつも https://github.com/p2hacks2026/pre-06/releases/download/main-latest/NEMU-main-setup.exe にある（`main` に `app/` かビルドの設定（`.github/workflows/app-build.yml`）が変わる push があるたびに作り直す。docs だけの push では変わらない）。
- PR が閉じる（マージを含む）と、その PR のプレリリースは消える。PR にまた push すると、新しいものに置き換わる（Discord にもまた書く）。
- フォークから出した PR は Releases に置けないので、「Checks」→「アプリのビルド」の「Artifacts」から zip をダウンロードする（GitHub へのログインが要る）。
- 「スマート アプリ コントロール」がオンの PC では、署名のないアプリは止められ、「詳細情報」→「実行」でも進めない。オンかどうかは、「Windows セキュリティ」→「アプリとブラウザー コントロール」→「スマート アプリ コントロール」で見られる。オンのときは、別の PC で試す（オフにすると、その PC を守るしくみが 1 つ減る。オフにするかは、PC の持ち主が決める）。
- `app/` が変わらない PR には、インストーラーはできない。
- チームの外の人が出した PR のインストーラーは、差分を読んでから実行する（PR のコードが、そのまま自分の PC で動くため）。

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
- デスクトップの右下に NEMU. が出る。終わるときは、タスクトレイの NEMU. のアイコン（「^」の中に隠れていることがある）をクリックして「NEMU. を終了」を選ぶ。
- 確かめることの一覧は [`app/README.md`](../app/README.md)。

### Rust を入れずに、フロントエンドだけ動かす

3D や動きを作る人は、Node.js だけで作業できる。

```bash
cd app
npm install
npm run dev
```

http://localhost:1420 を Chrome で開く。バックエンドはダミーが代わりに返事をする（クリックを下のアプリに通すところだけは、Tauri で起動したときにしか確かめられない）。
