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
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$null = [Windows.Devices.Radios.Radio, Windows.Devices.Radios, ContentType = WindowsRuntime]
$null = [Windows.Devices.Radios.RadioState, Windows.Devices.Radios, ContentType = WindowsRuntime]

$dndPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'
$dndName = 'NOC_GLOBAL_SETTING_TOASTS_ENABLED'

function Get-RadioMap {
  $map = @{}
  try {
    $radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
    foreach ($r in $radios) {
      $map[$r.Kind.ToString()] = $r
    }
  } catch {
    # Leave map empty; radios report null (unknown).
  }
  return $map
}

function Get-DndEnabled {
  try {
    $value = (Get-ItemProperty -Path $dndPath -Name $dndName -ErrorAction Stop).$dndName
    return ([int]$value -eq 0)
  } catch {
    return $false
  }
}

function Set-DndEnabled([bool]$on) {
  try {
    if (-not (Test-Path $dndPath)) {
      New-Item -Path $dndPath -Force | Out-Null
    }
    New-ItemProperty -Path $dndPath -Name $dndName -Value $(if ($on) { 0 } else { 1 }) -PropertyType DWord -Force | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Get-SystemState {
  $radios = Get-RadioMap
  $wifi = $null
  $bluetooth = $null
  if ($radios.ContainsKey('WiFi')) { $wifi = ($radios['WiFi'].State.ToString() -eq 'On') }
  if ($radios.ContainsKey('Bluetooth')) { $bluetooth = ($radios['Bluetooth'].State.ToString() -eq 'On') }

  return [ordered]@{
    status      = 'ok'
    wifi        = $wifi
    bluetooth   = $bluetooth
    dnd         = Get-DndEnabled
    nightLight  = $null
  }
}

function Invoke-SystemRequest($req) {
  try {
    $action = if ($req.action) { ([string]$req.action).ToLowerInvariant() } else { 'status' }
    if ($action -eq 'set') {
      $target = if ($req.target) { ([string]$req.target).ToLowerInvariant() } else { '' }
      $desired = [bool]$req.enabled
      $changed = $false

      switch ($target) {
        'wifi' {
          $radios = Get-RadioMap
          if ($radios.ContainsKey('WiFi')) {
            $state = if ($desired) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
            $access = Await ($radios['WiFi'].SetStateAsync($state)) ([Windows.Devices.Radios.RadioAccessStatus])
            $changed = ($access.ToString() -eq 'Allowed')
          }
        }
        'bluetooth' {
          $radios = Get-RadioMap
          if ($radios.ContainsKey('Bluetooth')) {
            $state = if ($desired) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
            $access = Await ($radios['Bluetooth'].SetStateAsync($state)) ([Windows.Devices.Radios.RadioAccessStatus])
            $changed = ($access.ToString() -eq 'Allowed')
          }
        }
        'dnd' {
          $changed = Set-DndEnabled $desired
        }
        'nightlight' {
          return [ordered]@{ status = 'settings'; message = 'Night Light is managed by Windows Settings'; uri = 'ms-settings:display-nightlight' }
        }
        default {
          return [ordered]@{ status = 'error'; message = 'Unknown target' }
        }
      }

      $state = Get-SystemState
      if (-not $changed) {
        $state.status = 'error'
        $state.message = 'Failed to change setting (permission or hardware restriction)'
      }
      return $state
    }

    return (Get-SystemState)
  } catch {
    return [ordered]@{ status = 'error'; message = 'System control failed' }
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
      $res = Invoke-SystemRequest $req
    } catch {
      $res = [ordered]@{ status = 'error'; message = 'Invalid request' }
    }
    $out = [ordered]@{ id = $id }
    foreach ($key in $res.Keys) { $out[$key] = $res[$key] }
    Write-Response $out
  }
} else {
  Write-Response (Invoke-SystemRequest @{ action = 'status' })
}
