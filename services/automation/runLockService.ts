import 'server-only';
import fs from 'fs';
import path from 'path';
import { prisma } from '@/lib/prisma';

const DEFAULT_LOCK_FILE = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  'storage',
  'locks',
  'automation-runner.lock'
);

export const DEFAULT_STALE_LOCK_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

interface LockFilePayload {
  pid: number;
  startedAt: string;
  trigger: string;
  runId?: string;
}

export interface LockAcquisitionResult {
  acquired: boolean;
  staleRunsRecovered: number;
  activeRunId?: string;
  reason?: string;
  lockPath: string;
}

/**
 * Checks whether an OS process ID is currently alive.
 */
function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM means process exists but owned by another user; ESRCH means no such process
    return err?.code === 'EPERM';
  }
}

/**
 * Marks stale/crashed RUNNING AutomationRun rows as FAILED so the queue recovers safely.
 */
export async function recoverStaleAutomationRuns(
  staleTimeoutMs: number = DEFAULT_STALE_LOCK_TIMEOUT_MS
): Promise<{ recoveredCount: number; activeRuns: Array<{ id: string; startTime: Date }> }> {
  const now = new Date();
  const runningRuns = await prisma.automationRun.findMany({
    where: { status: 'RUNNING' },
    orderBy: { startTime: 'desc' },
    select: { id: true, startTime: true, runType: true, errors: true },
  });

  let recoveredCount = 0;
  const activeRuns: Array<{ id: string; startTime: Date }> = [];

  for (const run of runningRuns) {
    const ageMs = now.getTime() - run.startTime.getTime();
    if (ageMs >= staleTimeoutMs) {
      let existingErrors: string[] = [];
      if (run.errors) {
        try {
          existingErrors = JSON.parse(run.errors);
        } catch {
          existingErrors = [run.errors];
        }
      }
      existingErrors.push(
        `Recovered stale interrupted run after ${Math.round(ageMs / 1000)}s without completion.`
      );

      await prisma.automationRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          completionTime: now,
          errors: JSON.stringify(existingErrors),
        },
      });

      try {
        await prisma.activityLog.create({
          data: {
            automationRunId: run.id,
            level: 'WARN',
            action: 'AUTOMATION_STALE_RUN_RECOVERED',
            entityType: 'AutomationRun',
            entityId: run.id,
            details: JSON.stringify({
              runType: run.runType,
              ageSeconds: Math.round(ageMs / 1000),
            }),
          },
        });
      } catch {}

      recoveredCount++;
    } else {
      activeRuns.push({ id: run.id, startTime: run.startTime });
    }
  }

  return { recoveredCount, activeRuns };
}

/**
 * Acquires both OS-level lockfile and DB active-run check to prevent overlapping runs.
 * Automatically cleans up orphaned lockfiles from crashed processes.
 */
export async function acquireAutomationLock(options: {
  trigger: string;
  staleLockTimeoutMs?: number;
  lockFilePath?: string;
}): Promise<LockAcquisitionResult> {
  const lockPath = options.lockFilePath || DEFAULT_LOCK_FILE;
  const staleTimeoutMs = options.staleLockTimeoutMs ?? DEFAULT_STALE_LOCK_TIMEOUT_MS;
  const lockDir = path.dirname(lockPath);

  if (!fs.existsSync(lockDir)) {
    fs.mkdirSync(lockDir, { recursive: true });
  }

  // 1. Recover stale DB runs and check if another active DB run is in progress
  const { recoveredCount, activeRuns } = await recoverStaleAutomationRuns(staleTimeoutMs);
  let totalRecovered = recoveredCount;

  // 2. Check existing OS lockfile
  if (fs.existsSync(lockPath)) {
    let existingLock: LockFilePayload | null = null;
    try {
      existingLock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as LockFilePayload;
    } catch {
      existingLock = null;
    }

    const lockAgeMs = existingLock?.startedAt
      ? Date.now() - new Date(existingLock.startedAt).getTime()
      : Infinity;
    const pidAlive = existingLock?.pid ? isProcessAlive(existingLock.pid) : false;

    if (pidAlive && lockAgeMs < staleTimeoutMs) {
      return {
        acquired: false,
        staleRunsRecovered: totalRecovered,
        activeRunId: existingLock?.runId || activeRuns[0]?.id,
        reason: `Another automation runner (PID ${existingLock?.pid}) is currently executing.`,
        lockPath,
      };
    }

    // Dead PID or stale lockfile -> remove and recover
    try {
      fs.unlinkSync(lockPath);
    } catch {}

    // If a DB run was marked active by that dead PID, recover it too
    if (existingLock?.runId) {
      const deadRun = activeRuns.find((r) => r.id === existingLock?.runId);
      if (deadRun) {
        await prisma.automationRun.update({
          where: { id: deadRun.id },
          data: {
            status: 'FAILED',
            completionTime: new Date(),
            errors: JSON.stringify([
              `Recovered interrupted run whose process (PID ${existingLock.pid}) terminated unexpectedly.`,
            ]),
          },
        });
        totalRecovered++;
        const idx = activeRuns.findIndex((r) => r.id === deadRun.id);
        if (idx >= 0) activeRuns.splice(idx, 1);
      }
    }
  }

  if (activeRuns.length > 0) {
    return {
      acquired: false,
      staleRunsRecovered: totalRecovered,
      activeRunId: activeRuns[0].id,
      reason: `Active automation run "${activeRuns[0].id}" is already RUNNING in database.`,
      lockPath,
    };
  }

  // 3. Create lockfile atomically
  const payload: LockFilePayload = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    trigger: options.trigger,
  };

  try {
    fs.writeFileSync(lockPath, JSON.stringify(payload, null, 2), { flag: 'wx' });
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      return {
        acquired: false,
        staleRunsRecovered: totalRecovered,
        reason: 'Concurrent lock acquisition detected.',
        lockPath,
      };
    }
    throw err;
  }

  return {
    acquired: true,
    staleRunsRecovered: totalRecovered,
    lockPath,
  };
}

/**
 * Updates lockfile metadata with the active AutomationRun ID.
 */
export function attachRunIdToLock(lockPath: string, runId: string): void {
  try {
    if (!fs.existsSync(lockPath)) return;
    const payload = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as LockFilePayload;
    payload.runId = runId;
    fs.writeFileSync(lockPath, JSON.stringify(payload, null, 2));
  } catch {
    // Non-fatal metadata update
  }
}

/**
 * Releases the filesystem lock cleanly.
 */
export function releaseAutomationLock(lockPath: string = DEFAULT_LOCK_FILE): void {
  try {
    if (fs.existsSync(lockPath)) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Non-fatal cleanup
  }
}
