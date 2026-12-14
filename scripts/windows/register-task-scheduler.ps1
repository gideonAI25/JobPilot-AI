<#
.SYNOPSIS
  Registers (or updates) the JobPilot AI Windows Scheduled Task for 9:00 AM, 3:00 PM, and 9:00 PM WAT.

.DESCRIPTION
  Configures Task Scheduler to execute JobPilot independently of the Next.js dashboard:
  - Daily triggers at 09:00, 15:00 (3:00 PM), and 21:00 (9:00 PM) local WAT time.
  - Missed-task catchup enabled (-StartWhenAvailable).
  - Overlap prevention enabled (-MultipleInstances IgnoreNew) + lockfile/DB guard inside runner.
  - Automatic retries on failure (-RestartCount 2, every 5 minutes).
  - Runs on AC power or battery without stopping if unplugged.
#>

param(
  [string]$TaskName = "JobPilot-AI-Automation"
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $ScriptDir)
$WrapperScript = Join-Path $ScriptDir "run-scheduled-automation.ps1"

if (-not (Test-Path $WrapperScript)) {
  throw "Scheduler wrapper script not found at: $WrapperScript"
}

$CurrentTz = (tzutil /g).Trim()
if ($CurrentTz -ne "W. Central Africa Standard Time") {
  Write-Warning "Windows timezone is '$CurrentTz'. Expected 'W. Central Africa Standard Time' (WAT, UTC+1) so 09:00 / 15:00 / 21:00 align with Nigeria WAT."
} else {
  Write-Host "Verified OS Timezone: $CurrentTz (Nigeria WAT, UTC+1)" -ForegroundColor Green
}

$PowerShellExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$WrapperScript`" -Trigger SCHEDULED_CRON"

# Action: Execute PowerShell wrapper with exact repository Start-In directory
$Action = New-ScheduledTaskAction `
  -Execute $PowerShellExe `
  -Argument $Arguments `
  -WorkingDirectory $ProjectRoot

# Triggers: Exactly 9:00 AM, 3:00 PM, and 9:00 PM WAT daily
$TriggerMorning = New-ScheduledTaskTrigger -Daily -At "09:00"
$TriggerAfternoon = New-ScheduledTaskTrigger -Daily -At "15:00"
$TriggerEvening = New-ScheduledTaskTrigger -Daily -At "21:00"

# Reliability Settings
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30) `
  -RestartCount 2 `
  -RestartInterval (New-TimeSpan -Minutes 5)

# Execution Principal (runs under current Windows user when logged in; no password prompt required)
$UserId = "$env:USERDOMAIN\$env:USERNAME"
$Principal = New-ScheduledTaskPrincipal `
  -UserId $UserId `
  -LogonType Interactive `
  -RunLevel Limited

$Description = "JobPilot AI automated job discovery, evaluation, selection, tailored materials preparation, and Telegram notifications (9:00 AM, 3:00 PM, 9:00 PM WAT). Independent of Next.js dashboard."

$Existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($Existing) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Host "Removed existing scheduled task '$TaskName' before updating." -ForegroundColor Yellow
}

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger @($TriggerMorning, $TriggerAfternoon, $TriggerEvening) `
  -Settings $Settings `
  -Principal $Principal `
  -Description $Description | Out-Null

Write-Host "`nRegistered Windows Scheduled Task '$TaskName' successfully!" -ForegroundColor Green
Write-Host "  Program/script:   $PowerShellExe"
Write-Host "  Arguments:        $Arguments"
Write-Host "  Start in:         $ProjectRoot"
Write-Host "  Triggers:         Daily at 9:00 AM, 3:00 PM, and 9:00 PM ($CurrentTz)"
Write-Host "  Missed Task:      StartWhenAvailable = Enabled"
Write-Host "  Overlap Guard:    MultipleInstances = IgnoreNew (+ runner file/DB lock)"
Write-Host "  Failure Retries:  2 retries, 5m interval"
Write-Host "  Logs Location:    $(Join-Path $ProjectRoot 'storage\logs\scheduler')"
