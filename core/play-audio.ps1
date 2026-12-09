param(
  [Parameter(Mandatory=$true)][string]$FilePath,
  [double]$Volume = 0.9,
  [double]$Speed = 1.0
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $FilePath)) {
  Write-Error "Audio file not found: $FilePath"
  exit 1
}

Add-Type -AssemblyName PresentationCore
$player = New-Object System.Windows.Media.MediaPlayer
$player.Volume = [Math]::Max(0.0, [Math]::Min(1.0, $Volume))
$player.SpeedRatio = [Math]::Max(0.5, [Math]::Min(2.0, $Speed))

$resolved = (Resolve-Path -LiteralPath $FilePath).Path
$uri = New-Object System.Uri($resolved)
$player.Open($uri)

$waited = 0
while (-not $player.NaturalDuration.HasTimeSpan -and $waited -lt 80) {
  Start-Sleep -Milliseconds 100
  $waited++
}

if (-not $player.NaturalDuration.HasTimeSpan) {
  $player.Close()
  Write-Error "Unable to load audio duration for $resolved"
  exit 2
}

$durationMs = [int]([Math]::Ceiling($player.NaturalDuration.TimeSpan.TotalMilliseconds / [Math]::Max(0.5, $Speed)))
$player.Play()
Start-Sleep -Milliseconds ($durationMs + 350)
$player.Stop()
$player.Close()
exit 0
