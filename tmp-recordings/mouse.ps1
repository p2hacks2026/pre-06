param([string]$mode = "circle", [int]$cx = 960, [int]$cy = 540, [int]$r = 250, [double]$secs = 6, [int]$dx = -300, [int]$dy = -300, [string]$mod = "")
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
}
"@
[M]::SetProcessDPIAware() | Out-Null
$sw = [Diagnostics.Stopwatch]::StartNew()
if ($mode -eq "circle") {
  while ($sw.Elapsed.TotalSeconds -lt $secs) {
    $t = $sw.Elapsed.TotalSeconds / 3.0 * 2 * [Math]::PI
    [M]::SetCursorPos([int]($cx + $r * [Math]::Cos($t)), [int]($cy + $r * [Math]::Sin($t))) | Out-Null
    Start-Sleep -Milliseconds 15
  }
} elseif ($mode -eq "wiggle") {
  while ($sw.Elapsed.TotalSeconds -lt $secs) {
    $t = $sw.Elapsed.TotalSeconds / 1.0 * 2 * [Math]::PI
    [M]::SetCursorPos([int]($cx + $r * [Math]::Sin($t)), $cy) | Out-Null
    Start-Sleep -Milliseconds 15
  }
} elseif ($mode -eq "drag") {
  [M]::SetCursorPos($cx, $cy) | Out-Null; Start-Sleep -Milliseconds 300
  if ($mod -eq "ctrl") { [M]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero) }
  [M]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300
  $steps = [int]($secs * 60)
  for ($i = 1; $i -le $steps; $i++) {
    $k = $i / $steps
    if ($mod -eq "ctrl") { $x = $cx + [int]($dx * [Math]::Sin($k * 2 * [Math]::PI)); $y = $cy }
    else { $x = $cx + [int]($dx * $k); $y = $cy + [int]($dy * $k) }
    [M]::SetCursorPos($x, $y) | Out-Null; Start-Sleep -Milliseconds 16
  }
  Start-Sleep -Milliseconds 300
  [M]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  if ($mod -eq "ctrl") { [M]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero) }
}


