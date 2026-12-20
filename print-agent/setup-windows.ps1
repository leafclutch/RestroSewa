#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Guided one-click setup wizard for HRestroSewa Local Print Agent on a restaurant's Windows PC.
#>
$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "  HRestroSewa Local Print Agent Setup" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host "Node.js is not installed on this computer." -ForegroundColor Red
  Write-Host "Please install Node.js LTS from https://nodejs.org/ and run this setup again." -ForegroundColor Yellow
  Read-Host "Press Enter to exit"
  exit 1
}

$nodeVer = (& node -v).Trim()
Write-Host "Found Node.js $nodeVer at $($nodeCmd.Source)" -ForegroundColor Green

$defaultUrl = "https://hrestrosewa.leafclutch.com.np"
$pairingCode = ""
while ($true) {
  $serverUrl = Read-Host "HRestroSewa Server URL (just press Enter to use $defaultUrl)"
  if ([string]::IsNullOrWhiteSpace($serverUrl)) {
    $serverUrl = $defaultUrl
    break
  }
  $serverUrl = $serverUrl.Trim()
  if ($serverUrl -match '^HRS[-\s]?[A-Z0-9]{4}') {
    # Pairing code typed at the URL prompt: use the default server and keep the code.
    $pairingCode = $serverUrl
    $serverUrl = $defaultUrl
    Write-Host "That looks like a pairing code - using server $serverUrl" -ForegroundColor Yellow
    break
  }
  if ($serverUrl -notmatch '^https?://') { $serverUrl = "https://$serverUrl" }
  if ($serverUrl -match '^https?://([A-Za-z0-9-]+\.)+[A-Za-z0-9-]+(:\d+)?/?$' -or $serverUrl -match '^https?://localhost(:\d+)?/?$') {
    $serverUrl = $serverUrl.TrimEnd('/')
    break
  }
  Write-Host "That is not a valid server address. Example: $defaultUrl" -ForegroundColor Red
}

if ([string]::IsNullOrWhiteSpace($pairingCode)) {
  $pairingCode = Read-Host "Enter the 10-minute Pairing Code from Admin -> Workstations (e.g. HRS-XXXX-XXXX)"
}
if ([string]::IsNullOrWhiteSpace($pairingCode)) {
  Write-Host "Pairing code is required." -ForegroundColor Red
  Read-Host "Press Enter to exit"
  exit 1
}

$installRoot = "$env:PROGRAMDATA\HRestroSewaPrintAgent"
$installedAgentDir = Join-Path $installRoot "agent"
$configPath = Join-Path $installRoot "config.json"

Write-Host ""
Write-Host "Installing agent files to $installedAgentDir ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $installedAgentDir | Out-Null
Copy-Item -Path (Join-Path $PSScriptRoot "package.json") -Destination $installedAgentDir -Force
Copy-Item -Path (Join-Path $PSScriptRoot "src") -Destination $installedAgentDir -Recurse -Force
Copy-Item -Path (Join-Path $PSScriptRoot "scripts") -Destination $installedAgentDir -Recurse -Force

$agentEntry = Join-Path $installedAgentDir "src\index.mjs"
$installServiceScript = Join-Path $installedAgentDir "scripts\install-windows-service.ps1"

Write-Host "Pairing computer with $serverUrl ..." -ForegroundColor Cyan
& node $agentEntry pair --server $serverUrl.Trim() --code $pairingCode.Trim() --config $configPath
if ($LASTEXITCODE -ne 0) {
  Write-Host ""
  Write-Host "Pairing failed. Check the code and internet connection, then try again." -ForegroundColor Red
  Read-Host "Press Enter to exit"
  exit 1
}

Write-Host ""
Write-Host "Installing background Windows startup service..." -ForegroundColor Cyan
try {
  & $installServiceScript `
    -NodePath $nodeCmd.Source `
    -AgentEntry $agentEntry `
    -ConfigPath $configPath
} catch {
  Write-Host ""
  Write-Host "Pairing worked, but installing the background service failed:" -ForegroundColor Red
  Write-Host $_.Exception.Message -ForegroundColor Red
  Read-Host "Press Enter to exit"
  exit 1
}

Write-Host ""
Write-Host "Setup complete! The Print Agent is now running in the background." -ForegroundColor Green
Write-Host "Go back to HRestroSewa -> Workstations & Printing -> Auto-Print & Printers to select your thermal printer and run a Test Print." -ForegroundColor Green
Write-Host ""
Read-Host "Press Enter to close"
