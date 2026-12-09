<#
.SYNOPSIS
  Registers or updates a lightweight 2-minute Windows Scheduled Task on ANKUR
  to push TimeWatch biometric punches and device status into Plexi-ERP.
#>
[CmdletBinding()]
param(
  [string]$TaskName = "PlexiERP-TimeWatch-Sync",
  [int]$IntervalMinutes = 1,
  [int]$WatchSeconds = 50
)

$ErrorActionPreference = "Stop"

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $ScriptDir) { $ScriptDir = (Get-Location).Path }

$scriptFile = Join-Path $ScriptDir "sync-timewatch.ps1"
$configFile = Join-Path $ScriptDir "ankur-sync.config.json"

if (-not (Test-Path $scriptFile)) {
  throw "Missing $scriptFile"
}
if (-not (Test-Path $configFile)) {
  throw "Missing $configFile. Copy ankur-sync.config.example.json to ankur-sync.config.json and set erpBaseUrl, webhookSecret, and SQL password first."
}

$actionArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$scriptFile`" -WatchSeconds $WatchSeconds"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $actionArgs -WorkingDirectory $ScriptDir
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(15) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

Write-Output "Scheduled task '$TaskName' registered (every $IntervalMinutes min, watch=${WatchSeconds}s). Running an initial test sync now..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scriptFile -ForceDevices
