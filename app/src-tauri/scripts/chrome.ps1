# Chrome の中の押す場所を Windows UI Automation で探し、押す（app/src-tauri/src/chrome.rs から呼ぶ）。
# #85 のモック v2（desktop-input.ps1）から移した。座標は画面の物理ピクセル。結果は JSON で返す。
#   -Mode inspect：押す場所を探して { x, y, name } を返す
#   -Mode press  ：押す直前に、場所が変わっていないか・Chrome のウィンドウかを確かめ直してから左クリックする。
#                  -Text があれば、クリックのあとに貼り付けて Enter を押す（日本語入力の状態に左右されないよう、貼り付けにする）
param(
    [Parameter(Mandatory)][ValidateSet('inspect','press')][string] $Mode,
    [Parameter(Mandatory)][int] $BrowserPid,
    [Parameter(Mandatory)][ValidateSet('new-tab','address')][string] $Step,
    [int] $X,
    [int] $Y,
    [string] $Text
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NemuDesktop {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct Point { public int X, Y; }
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
}
"@
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# 拡大率に左右されない物理ピクセルで座標を扱う（Per Monitor v2）
$null = [NemuDesktop]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))

$browser = Get-Process -Id $BrowserPid -ErrorAction SilentlyContinue
if (!$browser -or $browser.ProcessName -ne 'chrome' -or $browser.MainWindowHandle -eq [IntPtr]::Zero) {
    throw 'Chrome のウィンドウが見つからない'
}
$window = $browser.MainWindowHandle
$root = [System.Windows.Automation.AutomationElement]::FromHandle($window)
$wantedType = if ($Step -eq 'new-tab') { [System.Windows.Automation.ControlType]::Button } else { [System.Windows.Automation.ControlType]::Edit }
$condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $wantedType)
$names = if ($Step -eq 'new-tab') { 'new tab|新しいタブ|新規タブ' } else { 'address and search|address bar|omnibox|アドレスバー|アドレス.*検索' }
$windowRect = [NemuDesktop+Rect]::new()
$null = [NemuDesktop]::GetWindowRect($window, [ref]$windowRect)

# ウィンドウの上の 160 ピクセル（タブとツールバー）にある、見えていて押せるものだけを探す
$target = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition) | Where-Object {
    $p = $_.Current
    $box = $p.BoundingRectangle
    $p.IsEnabled -and !$p.IsOffscreen -and !$box.IsEmpty -and $box.Width -gt 0 -and $box.Height -gt 0 -and
       $box.Top -lt ($windowRect.Top + 160) -and ($p.Name -match $names -or $p.AutomationId -match $names)
} | Select-Object -First 1
if (!$target) { throw "Chrome の押す場所（$Step）が見つからない" }
$rect = $target.Current.BoundingRectangle

# その点を受け取るのが Chrome のウィンドウか（NEMU. やほかのウィンドウに隠れていないか）
function Test-ChromePoint([int] $PointX, [int] $PointY) {
    $receiver = [NemuDesktop]::WindowFromPoint([NemuDesktop+Point]@{ X = $PointX; Y = $PointY })
    $top = [NemuDesktop]::GetAncestor($receiver, 2)
    [uint32]$owner = 0
    $null = [NemuDesktop]::GetWindowThreadProcessId($top, [ref]$owner)
    return $owner -eq $BrowserPid
}

$point = @{ x = [int]($rect.X + $rect.Width / 2); y = [int]($rect.Y + $rect.Height / 2); name = $target.Current.Name }
if ($Mode -eq 'inspect') {
    foreach ($fraction in @(0.5, 0.25, 0.75, 0.1, 0.9)) {
        $point.x = [int]($rect.X + $rect.Width * $fraction)
        if (Test-ChromePoint $point.x $point.y) { $point | ConvertTo-Json -Compress; exit }
    }
    throw 'Chrome の押す場所が、ほかのウィンドウに隠れている'
}

# press：承認されたあとに、場所が変わっていないかを確かめ直してから押す
if (![NemuDesktop]::SetForegroundWindow($window)) { throw 'Chrome を前に出せなかった' }
if (!$rect.Contains([double]$X, [double]$Y)) { throw '承認したあとに、Chrome の押す場所が動いた' }
if (!(Test-ChromePoint $X $Y)) { throw '承認した場所が、Chrome のウィンドウの上にない' }

$previous = [NemuDesktop+Point]::new()
$null = [NemuDesktop]::GetCursorPos([ref]$previous)
try {
    if (![NemuDesktop]::SetCursorPos($X, $Y)) { throw '承認した場所にマウスを動かせなかった' }
    [NemuDesktop]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero) # 左ボタンを押す
    [NemuDesktop]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) # 左ボタンを離す
} finally {
    # 使う人のマウスを元の場所に戻す
    $null = [NemuDesktop]::SetCursorPos($previous.X, $previous.Y)
}

if ($Text) {
    Start-Sleep -Milliseconds 300
    # 使う人のクリップボードを借りて貼り付け、あとで戻す
    $saved = Get-Clipboard -Raw -ErrorAction SilentlyContinue
    try {
        Set-Clipboard -Value $Text
        [System.Windows.Forms.SendKeys]::SendWait('^a^v')
        Start-Sleep -Milliseconds 150
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        Start-Sleep -Milliseconds 150
    } finally {
        if ($null -ne $saved) { Set-Clipboard -Value $saved } else { try { [System.Windows.Forms.Clipboard]::Clear() } catch {} }
    }
}
$point | ConvertTo-Json -Compress
