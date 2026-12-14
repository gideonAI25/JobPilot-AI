<#
.SYNOPSIS
  Windows Task Scheduler wrapper for the JobPilot AI standalone automation runner.

.DESCRIPTION
  - Guarantees the working directory is the JobPilot-Ai repository root.
  - Relies on scripts/test-bootstrap.js to load .env securely inside Node.js without logging secrets.
  - Captures full stdout/stderr into timestamped files under storage/logs/scheduler/.
  - Records execution status into last-run-status.json and scheduler-history.log.
  - Exits with the runner's exit code so Task Scheduler tracks success/failure accurately.
#>

param(
  [string]$Trigger = "SCHEDULED_CRON",
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ExtraArgs
)

$ErrorActionPreference = "Stop"

# 1. Resolve and set exact repository working directory
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $ScriptDir)
Set-Location $ProjectRoot

# 2. Prepare logging paths
$LogDir = Join-Path $ProjectRoot "storage\logs\scheduler"
if (-not (Test-Path $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

$TimestampTag = Get-Date -Format "yyyyMMdd_HHmmss"
$RunLogFile = Join-Path $LogDir "automation_$TimestampTag.log"
$LatestLogFile = Join-Path $LogDir "latest.log"
$HistoryLogFile = Join-Path $LogDir "scheduler-history.log"
$StatusJsonFile = Join-Path $LogDir "last-run-status.json"

$StartTimeUtc = (Get-Date).ToUniversalTime()
$StartTimeLocal = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

function Write-SchedulerLog {
  param([string]$Message)
  $Line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
  Add-Content -Path $RunLogFile -Value $Line -Encoding UTF8
  Write-Output $Line
}

Write-SchedulerLog "JobPilot AI Scheduler Wrapper Starting"
Write-SchedulerLog "Working Directory: $ProjectRoot"
Write-SchedulerLog "Trigger: $Trigger | OS Timezone: $(tzutil /g)"

# 3. Resolve Node.js binary and local tsx CLI cleanly (independent of interactive shell PATH)
$NodeExe = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $NodeExe)) {
  $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($NodeCmd) {
    $NodeExe = $NodeCmd.Source
  } else {
    $ErrMsg = "Node.js binary not found at $NodeExe or in PATH."
    Write-SchedulerLog "ERROR: $ErrMsg"
    Add-Content -Path $HistoryLogFile -Value "$StartTimeLocal | FAILED | exit=1 | $ErrMsg | log=$RunLogFile" -Encoding UTF8
    Copy-Item -Path $RunLogFile -Destination $LatestLogFile -Force
    exit 1
  }
}

$TsxCli = Join-Path $ProjectRoot "node_modules\tsx\dist\cli.mjs"
$BootstrapScript = Join-Path $ProjectRoot "scripts\test-bootstrap.js"
$RunnerScript = Join-Path $ProjectRoot "scripts\run-automation.ts"

foreach ($RequiredFile in @($TsxCli, $BootstrapScript, $RunnerScript)) {
  if (-not (Test-Path $RequiredFile)) {
    $ErrMsg = "Required file missing: $RequiredFile"
    Write-SchedulerLog "ERROR: $ErrMsg"
    Add-Content -Path $HistoryLogFile -Value "$StartTimeLocal | FAILED | exit=1 | $ErrMsg | log=$RunLogFile" -Encoding UTF8
    Copy-Item -Path $RunLogFile -Destination $LatestLogFile -Force
    exit 1
  }
}

# Verify .env presence (never print or copy secret values)
$EnvFile = Join-Path $ProjectRoot ".env"
if (Test-Path $EnvFile) {
  Write-SchedulerLog "Environment file detected (.env will be loaded securely inside Node process)."
} else {
  Write-SchedulerLog "WARNING: .env file not found at $EnvFile. Ensure DATABASE_URL and API keys are set."
}

# 4. Execute standalone automation runner & capture stdout + stderr safely
$NodeArgs = @(
  $TsxCli,
  "-r",
  $BootstrapScript,
  $RunnerScript,
  "--trigger=$Trigger"
)
if ($ExtraArgs -and $ExtraArgs.Count -gt 0) {
  $NodeArgs += $ExtraArgs
}

Write-SchedulerLog "Executing: $NodeExe $($NodeArgs -join ' ')"
Write-SchedulerLog "----------------------------------------------------------------"

$ExitCode = 1
$ErrorActionPreference = "Continue"
try {
  & $NodeExe @NodeArgs 2>&1 | ForEach-Object {
    $LineText = $_.ToString()
    Add-Content -Path $RunLogFile -Value $LineText -Encoding UTF8
    Write-Output $LineText
  }
  $ExitCode = $LASTEXITCODE
  if ($null -eq $ExitCode) { $ExitCode = 0 }
} catch {
  $ExceptionMsg = $_.Exception.Message
  Write-SchedulerLog "FATAL WRAPPER EXCEPTION: $ExceptionMsg"
  $ExitCode = 1
}
$ErrorActionPreference = "Stop"

# 5. Record completion status & update latest.log
$EndTimeUtc = (Get-Date).ToUniversalTime()
$DurationSec = [Math]::Round(($EndTimeUtc - $StartTimeUtc).TotalSeconds, 2)
$EndTimeLocal = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

$StatusLabel = if ($ExitCode -eq 0) { "SUCCEEDED" } else { "FAILED" }
Write-SchedulerLog "----------------------------------------------------------------"
Write-SchedulerLog "Completed with status=$StatusLabel, exitCode=$ExitCode, duration=${DurationSec}s"

$StatusPayload = @{
  status           = $StatusLabel
  exitCode         = $ExitCode
  trigger          = $Trigger
  startedAtLocal   = $StartTimeLocal
  completedAtLocal = $EndTimeLocal
  durationSeconds  = $DurationSec
  logFile          = $RunLogFile
  workingDirectory = $ProjectRoot
} | ConvertTo-Json -Depth 3

Set-Content -Path $StatusJsonFile -Value $StatusPayload -Encoding UTF8
Add-Content -Path $HistoryLogFile -Value "$EndTimeLocal | $StatusLabel | exit=$ExitCode | duration=${DurationSec}s | trigger=$Trigger | log=$RunLogFile" -Encoding UTF8
Copy-Item -Path $RunLogFile -Destination $LatestLogFile -Force

# 6. Retain latest 50 log files to avoid unbounded disk growth
Get-ChildItem -Path $LogDir -Filter "automation_*.log" |
  Sort-Object LastWriteTime -Descending |
  Select-Object -Skip 50 |
  Remove-Item -Force -ErrorAction SilentlyContinue

exit $ExitCode
