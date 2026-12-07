# Issue #36 のクリック前通知を試す

Codex CLI が Windows UI Automation でテスト画面のボタンを読み、1つ選んでクリックする。Rust の MCP サーバーが、クリックに先立ってテスト画面に物理ピクセルの座標を送る。テスト画面は座標をログに書いてから受信を返す。

## 試し方

Windows の PowerShell で試作フォルダを開く。Rust の Windows MSVC ツールチェーンと Codex CLI が必要。`codex login status` が未ログインの場合は、自分の ChatGPT アカウントで `codex login` を行う。

Codex デスクトップ版を使っていて `codex` が見つからない場合は、付属の CLI でログインする。

```powershell
$codexExe = Join-Path (Get-AppxPackage -Name OpenAI.Codex).InstallLocation 'app\resources\codex.exe'
& $codexExe login
```

```powershell
cargo build --locked
.\try-codex.ps1
```

`nemu36/inspect_test_window` または `nemu36/click_test_button` の承認が表示されたら、今回の試行に限って許可する。テストウィンドウは主ディスプレイ上で、ボタンが他のウィンドウに隠れないようにする。検証中はマウスを動かさず、ボタンは CLI にクリックさせる。結果を確認して `/exit` するとスクリプトがログを表示する。

`target/debug/click-*.log` に `screen_read`、`plan_received`（座標）、`click_dispatch`、`click_received Weather` の順で記録されると成功。ログの数値は MCP サーバー起動時からの経過マイクロ秒。最後の行はボタンがクリックを受け取った時点の記録。

### `.ps1` の実行が制限されている場合

試作フォルダを開いた PowerShell に次のコマンドを貼り付ける。デスクトップ版に付属する CLI を使う場合は、上の手順で設定した `$codexExe` を使う。PATH に CLI がある場合は `$codexExe = 'codex.exe'` で指定できる。

```powershell
$binary = (Resolve-Path '.\target\debug\nemu-ai-action.exe').Path
$log = Join-Path (Split-Path $binary) "click-$([guid]::NewGuid()).log"
$cliArgs = @(
    '-a', 'on-request', '--sandbox', 'read-only'
    '-c', "mcp_servers.nemu36.command='$binary'"
    '-c', "mcp_servers.nemu36.args=['$log']"
    '-c', 'mcp_servers.nemu36.required=true'
    'Use only the nemu36 MCP tools. Inspect the test window and click Weather once using its observed name and exact coordinates. Do not use shell commands.'
)
& $codexExe @cliArgs
Get-Content -LiteralPath $log
```

## Issue #14 の座標と動きを試す

`overlay/` は本体と同じフロントエンド、モニター配置、体へのメッセージを使う検証用の Tauri アプリ。MCP サーバーと検証用 NEMU. は、実行ごとに作ったディレクトリを介してやりとりする。NEMU. が `touched` を返したら MCP がボタンをクリックし、NEMU. に戻るよう伝える。

1. `app/` で `npm.cmd run dev -- --port 1421` を起動する。
2. `prototypes/ai-action/` で `cargo build --locked` と `cargo build --locked --manifest-path overlay/Cargo.toml` を実行する。
3. 同じ試作フォルダで、検証用の NEMU. を起動して準備を確認する。

   ```powershell
   $run = (New-Item -ItemType Directory (Join-Path $PWD "target\coordinate-$([guid]::NewGuid())")).FullName
   $overlay = (Resolve-Path '.\overlay\target\debug\nemu-coordinate-overlay.exe').Path
   $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $PWD 'target\overlay-webview2'
   Start-Process -FilePath $overlay -ArgumentList ('"{0}"' -f $run)
   Test-Path (Join-Path $run 'overlay-ready')
   ```

4. `overlay-ready` ができたら、上の直接実行用コマンドの `$log` を `Join-Path $run 'click.log'` に変え、MCP の引数を `"mcp_servers.nemu36.args=['$log','$run']"` にする。

成功時は `plan_sent_to_nemu` → `nemu_touched` → `click_received Weather` → `nemu_landed` の順に記録される。NEMU. の移動、指先が届く瞬間、`Clicked Weather` の表示を同じ画面で録画する。

## Issue #36 の連続操作を試す

直接実行用コマンドの MCP 引数を `"mcp_servers.nemu36.args=['$log','--sequence']"` にする。CLI にはテスト画面で天気を開き、更新された画面を確認して詳細に進むよう頼む。最初の `Weather` のクリックでボタンの表示が変わる。各クリック前に画面を読み直す必要がある。テスト窓は通常のウィンドウより手前に表示される。クリック先が対象ボタンと一致しない場合は操作を止め、`hit_rejected` をログに残す。

成功時は `screen_read` → `plan_received` → `click_received Weather` → `screen_changed` → `screen_read` → `plan_received` → `click_received Forecast details` の順に記録される。

### Claude Code で同じ操作を試す

Claude Code CLI に自分の Claude アカウントでログインして、試作フォルダで次を実行する。Claude デスクトップ版に付属する CLI を使う場合は、`claude` の代わりにその実行ファイルを呼ぶ。

```powershell
$binary = (Resolve-Path '.\target\debug\nemu-ai-action.exe').Path
$run = Join-Path (Split-Path $binary) "claude-$([guid]::NewGuid())"
$config = "$run.json"
$log = "$run.log"
$mcp = @{mcpServers=@{nemu36=@{type='stdio'; command=$binary; args=@($log,'--sequence')}}}
[System.IO.File]::WriteAllText($config, ($mcp | ConvertTo-Json -Depth 5))
$prompt = 'Use only the nemu36 MCP tools. Inspect the test window and click Weather. Inspect the changed screen and click the button that opens the forecast details. Use the exact name and coordinates from each inspection.'
Measure-Command {
    claude -p $prompt --strict-mcp-config --mcp-config $config --tools= `
        --allowedTools 'mcp__nemu36__inspect_test_window,mcp__nemu36__click_test_button' | Out-Host
} | Select-Object TotalSeconds
Get-Content -LiteralPath $log
```
