#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Installs HRestroSewa Local Print Agent as a Windows background startup task running as SYSTEM.
  Starts automatically at boot (even before Windows login) and restarts automatically on failure.
#>
param(
  [string]$TaskName = "HRestroSewaPrintAgent",
  [string]$NodePath = (Get-Command node -ErrorAction Stop).Source,
  [string]$AgentEntry = (Resolve-Path (Join-Path $PSScriptRoot "..\src\index.mjs")).Path,
  [string]$ConfigPath = "$env:PROGRAMDATA\HRestroSewaPrintAgent\config.json"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ConfigPath)) {
  Write-Error "Config not found at $ConfigPath. Pair the agent first: node `"$AgentEntry`" pair --server <URL> --code <CODE>"
}

$logDir = Split-Path -Parent $ConfigPath
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# Re-install / re-pair: stop the old agent first. It still holds the previous
# (now replaced) token in memory, and MultipleInstances=IgnoreNew would make
# Start-ScheduledTask below a no-op while it is running.
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}

$action = New-ScheduledTaskAction `
  -Execute $NodePath `
  -Argument "`"$AgentEntry`" run --config `"$ConfigPath`"" `
  -WorkingDirectory (Split-Path -Parent $AgentEntry)

$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName
Write-Host "Installed and started background task '$TaskName'."
Write-Host "Config : $ConfigPath"
Write-Host "Node   : $NodePath"
