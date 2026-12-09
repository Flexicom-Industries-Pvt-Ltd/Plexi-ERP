<#
.SYNOPSIS
  Registers or updates a lightweight 2-minute Windows Scheduled Task on ANKUR
  to push TimeWatch biometric punches and device status into Plexi-ERP.
#>
[CmdletBinding()]
param(
  [string]$TaskName = "PlexiERP-TimeWatch-Sync",
  [int]$IntervalMinutes = 2
)

$ErrorActionPreference = "Stop"

$scriptFile = Join-Path $PSScriptRoot "sync-timewatch.ps1"
$configFile = Join-Path $PSScriptRoot "ankur-sync.config.json"

if (-not (Test-Path $scriptFile)) {
  throw "Missing $scriptFile"
}
if (-not (Test-Path $configFile)) {
  throw "Missing $configFile. Copy ankur-sync.config.example.json to ankur-sync.config.json and set erpBaseUrl, webhookSecret, and SQL password first."
}

$actionArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$scriptFile`""
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $actionArgs -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

Write-Output "Scheduled task '$TaskName' registered (every $IntervalMinutes min). Running an initial test sync now..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scriptFile -ForceDevices
