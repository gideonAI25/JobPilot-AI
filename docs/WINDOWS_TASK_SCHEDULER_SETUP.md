# JobPilot AI — Windows Task Scheduler Setup Guide

This guide explains how **JobPilot AI** is configured to execute automatically **3 times daily (WAT / Nigeria time)** independently of the Next.js web dashboard.

> [!IMPORTANT]
> **Power & Connectivity Requirement**: Windows Task Scheduler can only execute jobs while your computer is **powered on (or awake)** and **connected to the internet**. A completely shut-down PC cannot run scheduled tasks. With **Run task as soon as possible after a scheduled start is missed** enabled, if your PC was asleep or powered off during a scheduled slot, Windows will trigger the missed run once the PC is powered on and logged in.

---

## 1. Exact Scheduled Task Configuration

Task Name: **`JobPilot-AI-Automation`**

| Setting | Exact Value |
|---|---|
| **Program/script** | `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe` |
| **Add arguments (optional)** | `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\Users\HomePC\Desktop\JobPilot-Ai\scripts\windows\run-scheduled-automation.ps1" -Trigger SCHEDULED_CRON` |
| **Start in (optional)** | `C:\Users\HomePC\Desktop\JobPilot-Ai` |

### Trigger Configuration (West Africa Time — `W. Central Africa Standard Time`, UTC+1)
Three daily triggers are configured without altering the requested execution times:
1. **9:00 AM WAT** — Daily at `09:00`
2. **3:00 PM WAT** — Daily at `15:00`
3. **9:00 PM WAT** — Daily at `21:00`

### Settings & Reliability
- **Missed-Task Execution**: `Run task as soon as possible after a scheduled start is missed` (`-StartWhenAvailable`) is **enabled**.
- **Overlap Prevention**: `Do not start a new instance` (`-MultipleInstances IgnoreNew`) is **enabled** in Task Scheduler, layered with JobPilot's atomic lockfile (`storage/locks/automation-runner.lock`) and SQLite active-run check.
- **Failed Execution Retries**: `If the task fails, restart every 5 minutes` up to `2` attempts (`-RestartCount 2 -RestartInterval 5m`).
- **Power / Battery**: `AllowStartIfOnBatteries` and `DontStopIfGoingOnBatteries` are **enabled**, with a `30`-minute execution timeout (`-ExecutionTimeLimit 30m`).

### Execution Permissions (General Tab)
- **User Account**: Configured for your local Windows user (`<USERDOMAIN>\<USERNAME>`), `Run only when user is logged on` (`LogonType Interactive`, `RunLevel Limited`).
  - *Note*: If you later want the task to run when Windows is booted to the lock screen without signing in, open Task Scheduler (`taskschd.msc`) as Administrator, switch the task to **Run whether user is logged on or not**, and enter your Windows credentials (or `S4U`).

---

## 2. How Environment Variables & Working Directory Work

- The PowerShell wrapper (`scripts/windows/run-scheduled-automation.ps1`) sets the working directory explicitly to `C:\Users\HomePC\Desktop\JobPilot-Ai` so relative paths (`dev.db`, `storage/`) always resolve properly.
- Node.js (`C:\Program Files\nodejs\node.exe`) executes the local `tsx` compiler (`node_modules\tsx\dist\cli.mjs`) with `scripts/test-bootstrap.js`.
- `scripts/test-bootstrap.js` loads `.env` (`DATABASE_URL`, `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) directly into the server-side Node process in memory — secrets are **never** written into Task Scheduler logs or shell output.
- The Next.js dev/production server does **not** need to be running.

---

## 3. Logging & Status Locations

Every scheduled execution produces logs and telemetry in both filesystem logs and SQLite:

1. **Per-Run Timestamped Log**:  
   `storage\logs\scheduler\automation_YYYYMMDD_HHmmss.log`
2. **Latest Run Log**:  
   `storage\logs\scheduler\latest.log`
3. **Execution History Summary (1 line per run)**:  
   `storage\logs\scheduler\scheduler-history.log`
4. **Structured Last Run Status JSON**:  
   `storage\logs\scheduler\last-run-status.json`
5. **SQLite & Dashboard Telemetry**:  
   Recorded in `AutomationRun`, `ActivityLog`, and `NotificationLog` — visible in JobPilot at `/automation` and `/settings` whenever you open the dashboard.

---

## 4. Registering, Testing & Inspecting Commands

### Register / Re-register the Scheduled Task
```powershell
npm run automation:schedule:register
```

### Trigger a Manual Scheduled Run via Windows Task Scheduler
```powershell
Start-ScheduledTask -TaskName "JobPilot-AI-Automation"
```

### Inspect Task Status, Next Run Time & Last Result
```powershell
Get-ScheduledTaskInfo -TaskName "JobPilot-AI-Automation" | Format-List LastRunTime, LastTaskResult, NextRunTime, NumberOfMissedRuns
```
*(A `LastTaskResult` of `0` indicates clean completion.)*

### View Latest Scheduler Log
```powershell
Get-Content .\storage\logs\scheduler\latest.log
```
