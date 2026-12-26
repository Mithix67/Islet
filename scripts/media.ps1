param(
  [switch]$Worker
)

$ErrorActionPreference = 'Stop'
try {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [Console]::InputEncoding = $utf8
  [Console]::OutputEncoding = $utf8
} catch {}

Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null

$thumbCs = Join-Path $PSScriptRoot 'thumb.cs'
$thumbRefs = @(
  "$env:windir\Microsoft.NET\Framework\v4.0.30319\System.Runtime.WindowsRuntime.dll",
  "$env:windir\Microsoft.NET\assembly\GAC_MSIL\System.Runtime.WindowsRuntime\v4.0_4.0.0.0__b77a5c561934e089\System.Runtime.WindowsRuntime.dll",
  (Get-ChildItem "$env:windir\Microsoft.NET\assembly\GAC_MSIL\System.Runtime.InteropServices.WindowsRuntime" -Recurse -Filter *.dll -ErrorAction SilentlyContinue | Select-Object -First 1).FullName,
  "$env:windir\System32\WinMetadata\Windows.Foundation.winmd",
  "$env:windir\System32\WinMetadata\Windows.Media.winmd",
  "$env:windir\System32\WinMetadata\Windows.Storage.winmd"
)
try {
  Add-Type -Path $thumbCs -ReferencedAssemblies $thumbRefs -ErrorAction Stop
} catch {
  try { [Console]::Error.WriteLine("thumb compile failed: $($_.Exception.Message)") } catch {}
}
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSession, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]

$script:thumbCache = @{}

function Get-MediaState([string]$Command) {
  try {
    $manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    $session = $manager.GetCurrentSession()

    if ($null -eq $session) {
      return [ordered]@{ status = 'none' }
    }

    if (-not [string]::IsNullOrWhiteSpace($Command)) {
      switch ($Command.ToLowerInvariant()) {
        'play'     { $null = Await ($session.TryPlayAsync()) ([bool]) }
        'pause'    { $null = Await ($session.TryPauseAsync()) ([bool]) }
        'next'     { $null = Await ($session.TrySkipNextAsync()) ([bool]) }
        'previous' { $null = Await ($session.TrySkipPreviousAsync()) ([bool]) }
        default    { }
      }
      $session = $manager.GetCurrentSession()
      if ($null -eq $session) {
        return [ordered]@{ status = 'none' }
      }
    }

    $mediaProps = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $timeline = $session.GetTimelineProperties()
    $playback = $session.GetPlaybackInfo()

    $title = ''
    $artist = ''
    $album = ''
    if ($null -ne $mediaProps) {
      $title = [string]$mediaProps.Title
      $artist = [string]$mediaProps.Artist
      $album = [string]$mediaProps.AlbumTitle
    }

    $position = 0
    $duration = 0
    try {
      $position = [double]$timeline.Position.TotalSeconds
      $duration = [double]($timeline.EndTime - $timeline.StartTime).TotalSeconds
    } catch {
      $position = 0
      $duration = 0
    }
    if ($position -lt 0) { $position = 0 }
    if ($duration -lt 0) { $duration = 0 }

    $isPlaying = $false
    try {
      $isPlaying = ($playback.PlaybackStatus.ToString() -eq 'Playing')
    } catch {
      $isPlaying = $false
    }

    $appId = ''
    try {
      $appId = [string]$session.SourceAppUserModelId
    } catch {
      $appId = ''
    }

$thumb = ''
    if ($title -or $artist -or $appId) {
      $thumbKey = "$appId|$title|$artist"
      if (-not $script:thumbCache.ContainsKey($thumbKey)) {
        $thumb = ''
        if ('ThumbHelper' -as [type]) {
          try { $thumb = [ThumbHelper]::GetThumbDataUrl($appId, $title, $artist) } catch { $thumb = '' }
        }
        $script:thumbCache[$thumbKey] = $thumb
      }
      $thumb = [string]$script:thumbCache[$thumbKey]
      if ($script:thumbCache.Count -gt 20) { $script:thumbCache.Clear(); $script:thumbCache[$thumbKey] = $thumb }
    }

    return [ordered]@{
      status    = 'ok'
      title     = $title
      artist     = $artist
      album     = $album
      position  = [math]::Floor($position)
      duration  = [math]::Floor($duration)
      isPlaying = $isPlaying
      app       = $appId
      thumb     = $thumb
    }
  } catch {
    return [ordered]@{ status = 'none' }
  }
}

function Write-Response($Object) {
  $json = ConvertTo-Json -InputObject $Object -Compress -Depth 5
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

if ($Worker) {
  while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $id = $null
    try {
      $req = ConvertFrom-Json -InputObject $line
      $id = $req.id
      $cmd = if ($req.command) { [string]$req.command } else { '' }
      $res = Get-MediaState $cmd
    } catch {
      $res = [ordered]@{ status = 'none' }
    }
    $out = [ordered]@{ id = $id }
    foreach ($key in $res.Keys) { $out[$key] = $res[$key] }
    Write-Response $out
  }
} else {
  Write-Response (Get-MediaState '')
}
