param(
  [Parameter(Mandatory=$true)][int]$Port,
  [string]$Token = "",
  [string]$Hotkey = "Alt+R"
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName WindowsBase

if (-not ("FishSelWin32" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class FishSelWin32 {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int vKey);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  [DllImport("user32.dll")]
  public static extern uint GetClipboardSequenceNumber();
}
"@
}

function Parse-HotkeySpec([string]$spec) {
  $clean = ($spec -as [string]).Trim()
  if (-not $clean -or $clean -match '^(none|off|disabled)$') {
    return $null
  }
  $parts = $clean -split '\+' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' }
  if ($parts.Count -eq 0) { return $null }

  [uint32]$mods = 0x4000 # MOD_NOREPEAT
  [uint32]$vk = 0

  foreach ($p in $parts) {
    $u = $p.ToUpperInvariant()
    switch ($u) {
      'ALT'     { $mods = $mods -bor 0x0001; continue }
      'CTRL'    { $mods = $mods -bor 0x0002; continue }
      'CONTROL' { $mods = $mods -bor 0x0002; continue }
      'SHIFT'   { $mods = $mods -bor 0x0004; continue }
      'WIN'     { $mods = $mods -bor 0x0008; continue }
      'SPACE'   { $vk = 0x20; continue }
      'ESC'     { $vk = 0x1B; continue }
      'ESCAPE'  { $vk = 0x1B; continue }
    }
    if ($u.Length -eq 1) {
      $ch = [int][char]$u[0]
      if (($ch -ge 0x41 -and $ch -le 0x5A) -or ($ch -ge 0x30 -and $ch -le 0x39)) {
        $vk = [uint32]$ch
        continue
      }
    }
    if ($u -match '^F([1-9]|1[0-2])$') {
      $fn = [int]$Matches[1]
      $vk = [uint32](0x6F + $fn)
      continue
    }
  }

  if ($vk -eq 0) { return $null }
  return @{ Modifiers = $mods; Vk = $vk; Label = $clean }
}

function Wait-ModifiersReleased([int]$maxMs = 600) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $maxMs) {
    $altDown   = ([FishSelWin32]::GetAsyncKeyState(0x12) -band 0x8000) -ne 0
    $ctrlDown  = ([FishSelWin32]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0
    $shiftDown = ([FishSelWin32]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0
    $winDown   = (([FishSelWin32]::GetAsyncKeyState(0x5B) -band 0x8000) -ne 0) -or (([FishSelWin32]::GetAsyncKeyState(0x5C) -band 0x8000) -ne 0)
    if (-not ($altDown -or $ctrlDown -or $shiftDown -or $winDown)) {
      break
    }
    Start-Sleep -Milliseconds 25
  }
  Start-Sleep -Milliseconds 30
}

function Send-CtrlC {
  $KEYEVENTF_KEYUP = 0x0002
  # Ensure Alt/Shift are released before sending Ctrl+C
  [FishSelWin32]::keybd_event(0x12, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)
  [FishSelWin32]::keybd_event(0x10, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 15
  [FishSelWin32]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 15
  [FishSelWin32]::keybd_event(0x43, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 20
  [FishSelWin32]::keybd_event(0x43, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 15
  [FishSelWin32]::keybd_event(0x11, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)
}

function Capture-SelectedText {
  $hadText = $false
  $prevText = ""
  try {
    if ([System.Windows.Clipboard]::ContainsText()) {
      $hadText = $true
      $prevText = [System.Windows.Clipboard]::GetText()
    }
  } catch {}

  Wait-ModifiersReleased 650

  $seqBefore = [FishSelWin32]::GetClipboardSequenceNumber()
  Send-CtrlC

  $changed = $false
  for ($i = 0; $i -lt 18; $i++) {
    Start-Sleep -Milliseconds 25
    if ([FishSelWin32]::GetClipboardSequenceNumber() -ne $seqBefore) {
      $changed = $true
      break
    }
  }

  $selected = ""
  if ($changed) {
    Start-Sleep -Milliseconds 30
    try {
      if ([System.Windows.Clipboard]::ContainsText()) {
        $selected = [System.Windows.Clipboard]::GetText()
      }
    } catch {}
  }

  if ($changed -and $hadText) {
    try {
      [System.Windows.Clipboard]::SetText($prevText)
    } catch {}
  }

  return ($selected -as [string]).Trim()
}

function Post-SelectionToSidecar([string]$text) {
  if (-not $text) { return }
  $uri = "http://127.0.0.1:$Port/api/speak-selection"
  $headers = @{
    "Content-Type" = "application/json; charset=utf-8"
    "X-Requested-With" = "FishVoiceHotkeyDaemon"
  }
  if ($Token) {
    $headers["x-sidecar-token"] = $Token
  }
  $payload = @{ text = $text } | ConvertTo-Json -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
  try {
    Invoke-RestMethod -Method Post -Uri $uri -Headers $headers -Body $bytes -TimeoutSec 45 | Out-Null
  } catch {}
}

$hkParsed = Parse-HotkeySpec $Hotkey
if ($null -eq $hkParsed) {
  exit 0
}

$HOTKEY_ID = 0x51F2
$script:busy = $false
$script:registered = $false

$params = New-Object System.Windows.Interop.HwndSourceParameters("FishVoiceSelectionHotkey")
$params.Width = 0
$params.Height = 0
$params.WindowStyle = 0
$params.ParentWindow = [IntPtr](-3) # HWND_MESSAGE
$source = New-Object System.Windows.Interop.HwndSource($params)
$hwnd = $source.Handle

$ok = [FishSelWin32]::RegisterHotKey($hwnd, $HOTKEY_ID, $hkParsed.Modifiers, $hkParsed.Vk)
if (-not $ok) {
  $source.Dispose()
  exit 2
}
$script:registered = $true

$source.AddHook({
  param([IntPtr]$h, [int]$msg, [IntPtr]$wParam, [IntPtr]$lParam, [ref]$handled)
  if ($msg -eq 0x0312 -and $wParam.ToInt32() -eq $HOTKEY_ID) {
    $handled.Value = $true
    if (-not $script:busy) {
      $script:busy = $true
      try {
        $sel = Capture-SelectedText
        if ($sel) {
          Post-SelectionToSidecar $sel
        }
      } finally {
        $script:busy = $false
      }
    }
  }
  return [IntPtr]::Zero
})

try {
  [System.Windows.Threading.Dispatcher]::Run()
} finally {
  if ($script:registered) {
    [FishSelWin32]::UnregisterHotKey($hwnd, $HOTKEY_ID) | Out-Null
  }
  $source.Dispose()
}
exit 0
