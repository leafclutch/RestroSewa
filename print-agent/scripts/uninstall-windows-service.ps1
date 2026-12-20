#Requires -RunAsAdministrator
param(
  [string]$TaskName = "HRestroSewaPrintAgent"
)

$ErrorActionPreference = "Stop"

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed background task '$TaskName'."
} else {
  Write-Host "Background task '$TaskName' was not installed."
}
