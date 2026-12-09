param(
  [Parameter(Mandatory=$true)][string]$FilePath,
  [double]$Volume = 0.9,
  [double]$Speed = 1.0,
  [int]$ShowWidget = 1,
  [string]$Hotkey = "Alt+S",
  [string]$HotkeyAction = "pause",
  [string]$PosFile = ""
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $FilePath)) {
  Write-Error "Audio file not found: $FilePath"
  exit 1
}

Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName WindowsBase

if (-not ("FishVoiceWin32" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class FishVoiceWin32 {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
}

function New-UnicodeString([int[]]$codes) {
  $chars = foreach ($c in $codes) { [char]$c }
  return (-join $chars)
}

# Pure ASCII-safe Chinese UI labels (immune to Windows PowerShell 5.1 ANSI/GBK BOM quirks)
$STR_PLAYING = New-UnicodeString @(0x64AD, 0x62A5, 0x4E2D) # Playing
$STR_PAUSED  = New-UnicodeString @(0x5DF2, 0x6682, 0x505C) # Paused
$STR_MIDDOT  = [string][char]0x00B7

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

function Format-Seconds([double]$sec) {
  if ([double]::IsNaN($sec) -or $sec -lt 0) { $sec = 0 }
  $total = [int][Math]::Floor($sec)
  $m = [int][Math]::Floor($total / 60)
  $s = $total % 60
  return ("{0}:{1:D2}" -f $m, $s)
}

$resolvedAudio = (Resolve-Path -LiteralPath $FilePath).Path
$player = New-Object System.Windows.Media.MediaPlayer
$player.Volume = [Math]::Max(0.0, [Math]::Min(1.0, $Volume))
$clampedSpeed = [Math]::Max(0.5, [Math]::Min(2.0, $Speed))
$player.SpeedRatio = $clampedSpeed

$script:isPaused = $false
$script:isClosing = $false
$script:hotkeyRegistered = $false
$script:hwnd = [IntPtr]::Zero
$HOTKEY_ID = 0x51F1

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="FishVoiceSpeaker"
        Width="162" Height="46"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ResizeMode="NoResize"
        ShowInTaskbar="False"
        ShowActivated="False">
  <Border x:Name="PillBorder"
          Margin="3"
          CornerRadius="20"
          Background="#EB0F172A"
          BorderBrush="#6638BDF8"
          BorderThickness="1">
    <Border.Effect>
      <DropShadowEffect BlurRadius="10" ShadowDepth="2" Opacity="0.42" Color="#000000"/>
    </Border.Effect>
    <Grid>
      <Grid.RowDefinitions>
        <RowDefinition Height="*"/>
        <RowDefinition Height="3"/>
      </Grid.RowDefinitions>

      <Grid Grid.Row="0" Margin="5,3,6,1">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="32"/>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="24"/>
        </Grid.ColumnDefinitions>

        <Border x:Name="SpeakerBtn"
                Grid.Column="0"
                Width="28" Height="28"
                CornerRadius="14"
                Background="#2E38BDF8"
                Cursor="Hand"
                ToolTip="&#x5DE6;&#x952E;&#xFF1A;&#x6682;&#x505C; / &#x7EE7;&#x7EED;&#x64AD;&#x653E;&#x0A;&#x53F3;&#x952E;&#xFF1A;&#x7ACB;&#x5373;&#x505C;&#x6B62;&#x5173;&#x95ED;">
          <Canvas Width="18" Height="18" HorizontalAlignment="Center" VerticalAlignment="Center">
            <Path x:Name="SpeakerCone"
                  Fill="#38BDF8"
                  Data="M 2,6.5 L 5.5,6.5 L 9.8,2.8 L 9.8,15.2 L 5.5,11.5 L 2,11.5 Z"/>
            <Path x:Name="SpeakerWave1"
                  Stroke="#38BDF8" StrokeThickness="1.6" StrokeStartLineCap="Round" StrokeEndLineCap="Round"
                  Data="M 12.2,6.2 A 3.6,3.6 0 0 1 12.2,11.8"/>
            <Path x:Name="SpeakerWave2"
                  Stroke="#38BDF8" StrokeThickness="1.6" StrokeStartLineCap="Round" StrokeEndLineCap="Round"
                  Data="M 14.4,4.0 A 6.5,6.5 0 0 1 14.4,14.0"/>
            <Path x:Name="SpeakerMuteSlash"
                  Visibility="Collapsed"
                  Stroke="#FBBF24" StrokeThickness="1.8" StrokeStartLineCap="Round" StrokeEndLineCap="Round"
                  Data="M 12.0,5.5 L 16.0,12.5 M 16.0,5.5 L 12.0,12.5"/>
          </Canvas>
        </Border>

        <StackPanel x:Name="DragArea"
                    Grid.Column="1"
                    VerticalAlignment="Center"
                    Margin="6,0,4,0"
                    Background="Transparent"
                    Cursor="SizeAll"
                    ToolTip="&#x6309;&#x4F4F;&#x62D6;&#x52A8;&#x4F4D;&#x7F6E;&#xFF08;&#x81EA;&#x52A8;&#x8BB0;&#x5FC6;&#xFF09;">
          <TextBlock x:Name="StatusText"
                     Text="&#x64AD;&#x62A5;&#x4E2D;"
                     Foreground="#E2E8F0"
                     FontSize="10.5"
                     FontWeight="SemiBold"/>
          <TextBlock x:Name="TimeText"
                     Text="0:00 / --:--"
                     Foreground="#94A3B8"
                     FontSize="9.5"
                     FontFamily="Consolas"/>
        </StackPanel>

        <Border x:Name="CloseBtn"
                Grid.Column="2"
                Width="22" Height="22"
                CornerRadius="11"
                Background="#1FFFFFFF"
                Cursor="Hand"
                ToolTip="&#x505C;&#x6B62;&#x5E76;&#x5173;&#x95ED;&#x8BED;&#x97F3;">
          <TextBlock Text="&#x2715;"
                     Foreground="#CBD5E1"
                     FontSize="10.5"
                     FontWeight="Bold"
                     HorizontalAlignment="Center"
                     VerticalAlignment="Center"/>
        </Border>
      </Grid>

      <Border Grid.Row="1" Margin="12,0,12,2" CornerRadius="1.5" Background="#2694A3B8" ClipToBounds="True">
        <Border x:Name="ProgressFill"
                HorizontalAlignment="Left"
                Width="0"
                Background="#38BDF8"
                CornerRadius="1.5"/>
      </Border>
    </Grid>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader($xaml)
$window = [System.Windows.Markup.XamlReader]::Load($reader)

$pillBorder      = $window.FindName("PillBorder")
$speakerBtn      = $window.FindName("SpeakerBtn")
$speakerCone     = $window.FindName("SpeakerCone")
$speakerWave1    = $window.FindName("SpeakerWave1")
$speakerWave2    = $window.FindName("SpeakerWave2")
$speakerSlash    = $window.FindName("SpeakerMuteSlash")
$dragArea        = $window.FindName("DragArea")
$statusText      = $window.FindName("StatusText")
$timeText        = $window.FindName("TimeText")
$closeBtn        = $window.FindName("CloseBtn")
$progressFill    = $window.FindName("ProgressFill")

$workArea = [System.Windows.SystemParameters]::WorkArea
$defaultLeft = [Math]::Max($workArea.Left + 16, $workArea.Right - $window.Width - 24)
$defaultTop  = [Math]::Max($workArea.Top + 16, $workArea.Bottom - $window.Height - 28)
$window.Left = $defaultLeft
$window.Top  = $defaultTop

if ($PosFile -and (Test-Path -LiteralPath $PosFile)) {
  try {
    $savedPos = Get-Content -LiteralPath $PosFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($null -ne $savedPos.left -and $null -ne $savedPos.top) {
      $l = [double]$savedPos.left
      $t = [double]$savedPos.top
      if ($l -ge ($workArea.Left - 20) -and $l -le ($workArea.Right - 60) -and
          $t -ge ($workArea.Top - 20) -and $t -le ($workArea.Bottom - 30)) {
        $window.Left = $l
        $window.Top  = $t
      }
    }
  } catch {}
}

function Save-WidgetPosition {
  if (-not $PosFile) { return }
  try {
    $dir = Split-Path -Parent $PosFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $obj = @{ left = [Math]::Round($window.Left); top = [Math]::Round($window.Top) } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($PosFile, $obj, [System.Text.Encoding]::UTF8)
  } catch {}
}

$brushCyan        = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#38BDF8")
$brushCyanBg      = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#2E38BDF8")
$brushCyanBorder  = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#6638BDF8")
$brushAmber       = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#FBBF24")
$brushAmberBg     = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#2EFBBF24")
$brushAmberBorder = (New-Object System.Windows.Media.BrushConverter).ConvertFromString("#77FBBF24")

$hkParsed = Parse-HotkeySpec $Hotkey
$hkLabel = if ($hkParsed) { $hkParsed.Label } else { "" }

function Update-VisualState {
  if ($script:isPaused) {
    $speakerBtn.Background = $brushAmberBg
    $pillBorder.BorderBrush = $brushAmberBorder
    $speakerCone.Fill = $brushAmber
    $speakerWave1.Visibility = [System.Windows.Visibility]::Collapsed
    $speakerWave2.Visibility = [System.Windows.Visibility]::Collapsed
    $speakerSlash.Visibility = [System.Windows.Visibility]::Visible
    $progressFill.Background = $brushAmber
    $statusText.Text = if ($hkLabel) { "$STR_PAUSED ($hkLabel)" } else { $STR_PAUSED }
  } else {
    $speakerBtn.Background = $brushCyanBg
    $pillBorder.BorderBrush = $brushCyanBorder
    $speakerCone.Fill = $brushCyan
    $speakerWave1.Visibility = [System.Windows.Visibility]::Visible
    $speakerWave2.Visibility = [System.Windows.Visibility]::Visible
    $speakerSlash.Visibility = [System.Windows.Visibility]::Collapsed
    $progressFill.Background = $brushCyan
    $statusText.Text = if ($hkLabel) { "$STR_PLAYING $STR_MIDDOT $hkLabel" } else { $STR_PLAYING }
  }
}

function Close-And-Exit([int]$code = 0) {
  if ($script:isClosing) { return }
  $script:isClosing = $true
  try { $timer.Stop() } catch {}
  try {
    if ($script:hotkeyRegistered -and $script:hwnd -ne [IntPtr]::Zero) {
      [FishVoiceWin32]::UnregisterHotKey($script:hwnd, $HOTKEY_ID) | Out-Null
      $script:hotkeyRegistered = $false
    }
  } catch {}
  try { $player.Stop() } catch {}
  try { $player.Close() } catch {}
  try { $window.Close() } catch {}
  [System.Windows.Threading.Dispatcher]::CurrentDispatcher.BeginInvokeShutdown([System.Windows.Threading.DispatcherPriority]::Normal)
}

function Toggle-PauseResume {
  if ($script:isClosing) { return }
  if ($script:isPaused) {
    $player.Play()
    $player.SpeedRatio = $clampedSpeed
    $script:isPaused = $false
  } else {
    $player.Pause()
    $script:isPaused = $true
  }
  Update-VisualState
}

$speakerBtn.Add_MouseLeftButtonUp({
  param($s, $e)
  $e.Handled = $true
  Toggle-PauseResume
})

$pillBorder.Add_MouseRightButtonUp({
  param($s, $e)
  $e.Handled = $true
  Close-And-Exit 0
})

$closeBtn.Add_MouseLeftButtonUp({
  param($s, $e)
  $e.Handled = $true
  Close-And-Exit 0
})

$dragArea.Add_MouseLeftButtonDown({
  param($s, $e)
  if ($e.LeftButton -eq [System.Windows.Input.MouseButtonState]::Pressed) {
    try {
      $window.DragMove()
      Save-WidgetPosition
    } catch {}
  }
})

$player.Add_MediaEnded({
  Close-And-Exit 0
})

$player.Add_MediaFailed({
  Close-And-Exit 2
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(100)
$script:openTicks = 0

$timer.Add_Tick({
  if ($script:isClosing) { return }
  if (-not $player.NaturalDuration.HasTimeSpan) {
    $script:openTicks++
    if ($script:openTicks -gt 100) {
      Close-And-Exit 2
    }
    return
  }

  $totalSec = $player.NaturalDuration.TimeSpan.TotalSeconds
  $posSec = $player.Position.TotalSeconds
  $timeText.Text = ("{0} / {1}" -f (Format-Seconds $posSec), (Format-Seconds $totalSec))

  $maxBarWidth = [Math]::Max(0.0, ($window.Width - 32.0))
  if ($totalSec -gt 0.05) {
    $ratio = [Math]::Max(0.0, [Math]::Min(1.0, ($posSec / $totalSec)))
    $progressFill.Width = $maxBarWidth * $ratio
  }

  if (-not $script:isPaused -and $totalSec -gt 0 -and $posSec -ge ($totalSec - 0.03)) {
    $script:endGraceTicks = ($script:endGraceTicks -as [int]) + 1
    if ($script:endGraceTicks -ge 4) {
      Close-And-Exit 0
    }
  } else {
    $script:endGraceTicks = 0
  }
})

$window.Add_SourceInitialized({
  $helper = New-Object System.Windows.Interop.WindowInteropHelper($window)
  $script:hwnd = $helper.Handle

  # WS_EX_TOOLWINDOW (0x80) | WS_EX_NOACTIVATE (0x08000000)
  $GWL_EXSTYLE = -20
  $exStyle = [FishVoiceWin32]::GetWindowLong($script:hwnd, $GWL_EXSTYLE)
  [FishVoiceWin32]::SetWindowLong($script:hwnd, $GWL_EXSTYLE, ($exStyle -bor 0x00000080 -bor 0x08000000)) | Out-Null

  if ($null -ne $hkParsed) {
    $ok = [FishVoiceWin32]::RegisterHotKey($script:hwnd, $HOTKEY_ID, $hkParsed.Modifiers, $hkParsed.Vk)
    $script:hotkeyRegistered = [bool]$ok
  }

  $src = [System.Windows.Interop.HwndSource]::FromHwnd($script:hwnd)
  if ($null -ne $src) {
    $src.AddHook({
      param([IntPtr]$hwnd, [int]$msg, [IntPtr]$wParam, [IntPtr]$lParam, [ref]$handled)
      # WM_HOTKEY = 0x0312
      if ($msg -eq 0x0312 -and $wParam.ToInt32() -eq $HOTKEY_ID) {
        $handled.Value = $true
        if ($HotkeyAction -eq 'stop') {
          Close-And-Exit 0
        } else {
          Toggle-PauseResume
        }
      }
      return [IntPtr]::Zero
    })
  }
})

Update-VisualState

if ($ShowWidget -eq 0) {
  $window.Width = 1
  $window.Height = 1
  $window.Opacity = 0
  $window.Left = -10000
  $window.Top = -10000
}

$player.Open((New-Object System.Uri($resolvedAudio)))
$player.Play()
$player.SpeedRatio = $clampedSpeed

$window.Show()
if ($ShowWidget -ne 0 -and $script:hwnd -ne [IntPtr]::Zero) {
  # SW_SHOWNOACTIVATE = 4
  [FishVoiceWin32]::ShowWindow($script:hwnd, 4) | Out-Null
}

$timer.Start()
[System.Windows.Threading.Dispatcher]::Run()
exit 0
