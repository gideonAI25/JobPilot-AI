import 'server-only';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { prisma } from '@/lib/prisma';
import { getScheduleInfo, formatDateInWAT } from './scheduleConfig';

const execFileAsync = promisify(execFile);

const SCHEDULER_LOG_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  'storage',
  'logs',
  'scheduler'
);

export interface AutomationRunSummaryItem {
  id: string;
  runType: string;
  status: string;
  trigger: string;
  startTime: string;
  startTimeWat: string;
  completionTime: string | null;
  completionTimeWat: string | null;
  durationMs: number | null;
  discoveredJobs: number;
  duplicatesRemoved: number;
  evaluatedJobs: number;
  qualifiedJobs: number;
  preparedApplications: number;
  errors: string[];
  activityLogCount: number;
}

export interface AutomationOverviewMetrics {
  totalRuns: number;
  successfulRuns: number;
  partialRuns: number;
  failedRuns: number;
  runningRuns: number;
  jobsDiscovered: number;
  duplicatesRemoved: number;
  jobsEvaluated: number;
  applicationsPrepared: number;
}

export interface AutomationActivityEntry {
  id: string;
  automationRunId: string | null;
  level: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: string | null;
  createdAt: string;
  createdAtWat: string;
}

export interface AutomationDashboardData {
  settings: {
    isEnabled: boolean;
    scheduleSummary: string;
    timezone: string;
    nextScheduledRun: string | null;
    nextScheduledRunWat: string;
    updatedAt: string;
  };
  metrics: AutomationOverviewMetrics;
  lastSuccessfulRun: AutomationRunSummaryItem | null;
  lastFailedRun: AutomationRunSummaryItem | null;
  activeRunningRun: AutomationRunSummaryItem | null;
  runs: AutomationRunSummaryItem[];
  recentActivityLogs: AutomationActivityEntry[];
  schedulerFileStatus: {
    status: string;
    exitCode: number;
    completedAtLocal: string;
    durationSeconds: number;
    logFile: string;
  } | null;
  availableLogFiles: Array<{
    name: string;
    sizeBytes: number;
    modifiedAt: string;
  }>;
}

export interface AutomationRunDetailData {
  run: AutomationRunSummaryItem;
  activityLogs: AutomationActivityEntry[];
  notifications: Array<{
    id: string;
    notificationType: string;
    status: string;
    title: string | null;
    message: string;
    externalId: string | null;
    error: string | null;
    sentAt: string | null;
    createdAt: string;
  }>;
}

function parseErrorsField(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((e) => String(e));
    return [String(parsed)];
  } catch {
    return [raw];
  }
}

function safeParseJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function extractDuplicatesFromActivityLogs(
  logs: Array<{ action: string; details: string | null }>
): number {
  for (const log of logs) {
    if (
      log.action === 'AUTOMATION_PIPELINE_COMPLETED' ||
      log.action === 'DISCOVERY_RUN_COMPLETED'
    ) {
      const parsed = safeParseJson<{
        duplicatesRemoved?: number;
        duplicatesSkipped?: number;
      }>(log.details);
      if (typeof parsed?.duplicatesRemoved === 'number') {
        return parsed.duplicatesRemoved;
      }
      if (typeof parsed?.duplicatesSkipped === 'number') {
        return parsed.duplicatesSkipped;
      }
    }
  }
  return 0;
}

function mapRunRowToItem(
  row: any,
  fallbackDuplicates?: number
): AutomationRunSummaryItem {
  const start = new Date(row.startTime);
  const end = row.completionTime ? new Date(row.completionTime) : null;
  const durationMs = end ? Math.max(0, end.getTime() - start.getTime()) : null;
  const duplicates =
    row.duplicatesRemoved && row.duplicatesRemoved > 0
      ? row.duplicatesRemoved
      : fallbackDuplicates ?? 0;

  return {
    id: row.id,
    runType: row.runType,
    status: row.status,
    trigger: row.trigger,
    startTime: start.toISOString(),
    startTimeWat: formatDateInWAT(start),
    completionTime: end ? end.toISOString() : null,
    completionTimeWat: end ? formatDateInWAT(end) : null,
    durationMs,
    discoveredJobs: row.discoveredJobs,
    duplicatesRemoved: duplicates,
    evaluatedJobs: row.evaluatedJobs,
    qualifiedJobs: row.qualifiedJobs,
    preparedApplications: row.preparedApplications,
    errors: parseErrorsField(row.errors),
    activityLogCount: row._count?.activityLogs ?? row.activityLogs?.length ?? 0,
  };
}

/**
 * Ensures the singleton AutomationSettings record exists in SQLite.
 */
export async function getOrCreateAutomationSettings() {
  let settings = await prisma.automationSettings.findUnique({
    where: { id: 'default' },
  });

  if (!settings) {
    settings = await prisma.automationSettings.create({
      data: {
        id: 'default',
        isEnabled: true,
        scheduleHours: '[9,15,21]',
        timezone: 'Africa/Lagos',
        updatedBy: 'SYSTEM',
      },
    });
  }

  return settings;
}

/**
 * Enables or disables scheduled automation in SQLite and attempts to sync Windows Task Scheduler.
 */
export async function setAutomationEnabled(
  isEnabled: boolean,
  updatedBy = 'CANDIDATE_DASHBOARD'
): Promise<{
  success: boolean;
  isEnabled: boolean;
  taskSchedulerSynced: boolean;
  syncMessage: string;
}> {
  await getOrCreateAutomationSettings();

  await prisma.automationSettings.update({
    where: { id: 'default' },
    data: {
      isEnabled,
      updatedBy,
    },
  });

  let taskSchedulerSynced = false;
  let syncMessage = 'Updated automation setting in SQLite.';

  if (process.platform === 'win32') {
    try {
      const cmd = isEnabled
        ? 'Enable-ScheduledTask -TaskName "JobPilot-AI-Automation" | Out-Null'
        : 'Disable-ScheduledTask -TaskName "JobPilot-AI-Automation" | Out-Null';
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', cmd],
        { timeout: 8000 }
      );
      taskSchedulerSynced = true;
      syncMessage = `Scheduled automation ${isEnabled ? 'enabled' : 'disabled'} in SQLite and Windows Task Scheduler.`;
    } catch (err: any) {
      syncMessage = `Updated in SQLite (Windows Task Scheduler sync note: ${
        err?.message ? String(err.message).split('\n')[0] : 'task unavailable'
      }).`;
    }
  }

  try {
    await prisma.activityLog.create({
      data: {
        level: 'INFO',
        action: isEnabled ? 'AUTOMATION_SCHEDULE_ENABLED' : 'AUTOMATION_SCHEDULE_DISABLED',
        entityType: 'AutomationSettings',
        entityId: 'default',
        details: JSON.stringify({
          isEnabled,
          updatedBy,
          taskSchedulerSynced,
        }),
      },
    });
  } catch {}

  return {
    success: true,
    isEnabled,
    taskSchedulerSynced,
    syncMessage,
  };
}

/**
 * Lists real log files created by the Windows Task Scheduler wrapper under storage/logs/scheduler.
 */
export function listSchedulerLogFiles(): Array<{
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}> {
  if (!fs.existsSync(SCHEDULER_LOG_DIR)) return [];
  const entries = fs
    .readdirSync(SCHEDULER_LOG_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.log'))
    .map((d) => {
      const full = path.join(SCHEDULER_LOG_DIR, d.name);
      const stat = fs.statSync(full);
      return {
        name: d.name,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

  return entries.slice(0, 30);
}

/**
 * Safely reads a scheduler log file (with strict basename path traversal guard).
 */
export function readSchedulerLogFile(fileName?: string): {
  fileName: string | null;
  content: string | null;
  files: Array<{ name: string; sizeBytes: number; modifiedAt: string }>;
} {
  const files = listSchedulerLogFiles();
  if (files.length === 0) {
    return { fileName: null, content: null, files: [] };
  }

  const targetName = fileName
    ? path.basename(fileName)
    : files.find((f) => f.name === 'latest.log')?.name || files[0].name;

  if (!files.some((f) => f.name === targetName)) {
    return { fileName: null, content: null, files };
  }

  const absPath = path.join(SCHEDULER_LOG_DIR, targetName);
  const content = fs.readFileSync(absPath, 'utf8');
  return { fileName: targetName, content, files };
}

/**
 * Aggregates complete real-time automation metrics, run history, and logs from SQLite.
 */
export async function getAutomationDashboardData(
  runLimit = 50
): Promise<AutomationDashboardData> {
  const settings = await getOrCreateAutomationSettings();
  const scheduleInfo = getScheduleInfo();

  const [
    runsRaw,
    totalRuns,
    completedCount,
    partialCount,
    failedCount,
    runningCount,
    aggregates,
    lastSuccessfulRaw,
    lastFailedRaw,
    activeRunningRaw,
    recentLogsRaw,
  ] = await Promise.all([
    prisma.automationRun.findMany({
      orderBy: { startTime: 'desc' },
      take: Math.min(Math.max(runLimit, 1), 100),
      include: {
        _count: { select: { activityLogs: true } },
        activityLogs: {
          where: {
            action: {
              in: ['AUTOMATION_PIPELINE_COMPLETED', 'DISCOVERY_RUN_COMPLETED'],
            },
          },
          select: { action: true, details: true },
          take: 2,
        },
      },
    }),
    prisma.automationRun.count(),
    prisma.automationRun.count({ where: { status: 'COMPLETED' } }),
    prisma.automationRun.count({ where: { status: 'PARTIAL_SUCCESS' } }),
    prisma.automationRun.count({ where: { status: 'FAILED' } }),
    prisma.automationRun.count({ where: { status: 'RUNNING' } }),
    prisma.automationRun.aggregate({
      _sum: {
        discoveredJobs: true,
        duplicatesRemoved: true,
        evaluatedJobs: true,
        preparedApplications: true,
      },
    }),
    prisma.automationRun.findFirst({
      where: { status: { in: ['COMPLETED', 'PARTIAL_SUCCESS'] } },
      orderBy: { startTime: 'desc' },
      include: { _count: { select: { activityLogs: true } } },
    }),
    prisma.automationRun.findFirst({
      where: { status: 'FAILED' },
      orderBy: { startTime: 'desc' },
      include: { _count: { select: { activityLogs: true } } },
    }),
    prisma.automationRun.findFirst({
      where: { status: 'RUNNING' },
      orderBy: { startTime: 'desc' },
      include: { _count: { select: { activityLogs: true } } },
    }),
    prisma.activityLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  const runs: AutomationRunSummaryItem[] = runsRaw.map((r) => {
    const fallbackDup = extractDuplicatesFromActivityLogs(r.activityLogs || []);
    return mapRunRowToItem(r, fallbackDup);
  });

  // Sum duplicates including historical activity-log fallbacks if run column is 0
  const totalDuplicatesSum =
    (aggregates._sum.duplicatesRemoved || 0) > 0
      ? aggregates._sum.duplicatesRemoved || 0
      : runs.reduce((acc, r) => acc + r.duplicatesRemoved, 0);

  let schedulerFileStatus: AutomationDashboardData['schedulerFileStatus'] = null;
  const statusJsonPath = path.join(SCHEDULER_LOG_DIR, 'last-run-status.json');
  if (fs.existsSync(statusJsonPath)) {
    schedulerFileStatus = safeParseJson(fs.readFileSync(statusJsonPath, 'utf8'));
  }

  return {
    settings: {
      isEnabled: settings.isEnabled,
      scheduleSummary: scheduleInfo.scheduleSummary,
      timezone: settings.timezone,
      nextScheduledRun: settings.isEnabled ? scheduleInfo.nextRunUtc.toISOString() : null,
      nextScheduledRunWat: settings.isEnabled
        ? scheduleInfo.nextRunWatFormatted
        : 'Paused (Scheduled Automation Disabled)',
      updatedAt: settings.updatedAt.toISOString(),
    },
    metrics: {
      totalRuns,
      successfulRuns: completedCount + partialCount,
      partialRuns: partialCount,
      failedRuns: failedCount,
      runningRuns: runningCount,
      jobsDiscovered: aggregates._sum.discoveredJobs || 0,
      duplicatesRemoved: totalDuplicatesSum,
      jobsEvaluated: aggregates._sum.evaluatedJobs || 0,
      applicationsPrepared: aggregates._sum.preparedApplications || 0,
    },
    lastSuccessfulRun: lastSuccessfulRaw ? mapRunRowToItem(lastSuccessfulRaw) : null,
    lastFailedRun: lastFailedRaw ? mapRunRowToItem(lastFailedRaw) : null,
    activeRunningRun: activeRunningRaw ? mapRunRowToItem(activeRunningRaw) : null,
    runs,
    recentActivityLogs: recentLogsRaw.map((log) => ({
      id: log.id,
      automationRunId: log.automationRunId,
      level: log.level,
      action: log.action,
      entityType: log.entityType,
      entityId: log.entityId,
      details: log.details,
      createdAt: log.createdAt.toISOString(),
      createdAtWat: formatDateInWAT(new Date(log.createdAt)),
    })),
    schedulerFileStatus,
    availableLogFiles: listSchedulerLogFiles(),
  };
}

/**
 * Retrieves complete details, logs, and notifications for a single AutomationRun.
 */
export async function getAutomationRunDetail(
  runId: string
): Promise<AutomationRunDetailData | null> {
  const dbRun = await prisma.automationRun.findUnique({
    where: { id: runId },
    include: {
      _count: { select: { activityLogs: true } },
    },
  });

  if (!dbRun) return null;

  const [activityLogsRaw, notificationsRaw] = await Promise.all([
    prisma.activityLog.findMany({
      where: {
        OR: [
          { automationRunId: runId },
          { entityType: 'AutomationRun', entityId: runId },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
    }),
    prisma.notificationLog.findMany({
      where: {
        metadata: {
          contains: runId,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  const fallbackDup = extractDuplicatesFromActivityLogs(activityLogsRaw);
  const run = mapRunRowToItem(dbRun, fallbackDup);

  return {
    run,
    activityLogs: activityLogsRaw.map((log) => ({
      id: log.id,
      automationRunId: log.automationRunId,
      level: log.level,
      action: log.action,
      entityType: log.entityType,
      entityId: log.entityId,
      details: log.details,
      createdAt: log.createdAt.toISOString(),
      createdAtWat: formatDateInWAT(new Date(log.createdAt)),
    })),
    notifications: notificationsRaw.map((n) => ({
      id: n.id,
      notificationType: n.notificationType,
      status: n.status,
      title: n.title,
      message: n.message,
      externalId: n.externalId,
      error: n.error,
      sentAt: n.sentAt ? n.sentAt.toISOString() : null,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}
