$ErrorActionPreference = 'Stop'

$codexCommand = Get-Command codex.exe -ErrorAction SilentlyContinue
if ($codexCommand) {
    $codexExe = $codexCommand.Source
} else {
    $desktopApp = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
    if (-not $desktopApp) { throw 'Codex CLI or the Codex desktop app is required.' }
    $codexExe = Join-Path $desktopApp.InstallLocation 'app\resources\codex.exe'
}

$binary = Join-Path $PSScriptRoot 'target\debug\nemu-ai-action.exe'
if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw 'Build the prototype first with cargo build --locked.'
}

$logPath = Join-Path $PSScriptRoot "target\debug\click-$([guid]::NewGuid()).log"
if ($binary.Contains("'") -or $logPath.Contains("'")) {
    throw "This script needs a checkout path without an apostrophe."
}
$prompt = @'
Use only the nemu36 MCP tools for this local UI test. Inspect the test window,
find the button whose label matches today's forecast topic (Weather), and click
it once by passing its observed name and exact coordinates. Do not type, use
shell commands, or operate any other window. Report the result briefly.
'@

& $codexExe -a on-request --sandbox read-only --cd $PSScriptRoot `
    --config "mcp_servers.nemu36.command='$binary'" `
    --config "mcp_servers.nemu36.args=['$logPath']" `
    --config 'mcp_servers.nemu36.required=true' $prompt
$cliExit = $LASTEXITCODE

if (-not (Test-Path -LiteralPath $logPath -PathType Leaf)) {
    throw "Codex exited with code $cliExit. The MCP server did not create a log."
}

Write-Host "MCP log: $logPath"
$log = Get-Content -LiteralPath $logPath -Raw
Write-Host $log
$sequence = [regex]::Match($log, '(?m)^(\d+) us plan_received x=-?\d+ y=-?\d+\r?\n(\d+) us click_dispatch Weather\r?\n(\d+) us click_received Weather\r?$')
if (-not $sequence.Success -or [long]$sequence.Groups[1].Value -ge [long]$sequence.Groups[3].Value) {
    throw "The log does not show that the plan arrived before the Weather click. Codex exit code: $cliExit."
}
Write-Host 'PASS: the test window received the click coordinates before receiving the Weather click.'
if ($cliExit -ne 0) {
    Write-Warning "The Windows log confirms the click, but Codex exited with code $cliExit."
}
