import 'server-only';
import { prisma } from '@/lib/prisma';
import {
  NotificationChannel,
  NotificationHistoryEntry,
  NotificationResult,
  NotificationTransport,
  NoSuitableJobsPayload,
  RunCompletedPayload,
  RunFailedPayload,
  SendNotificationRequest,
  TelegramConfigStatus,
  TelegramConnectionTestResult,
  ApplicationsAwaitingReviewPayload,
  UpcomingDeadlineItem,
} from './types';
import {
  formatApplicationsAwaitingReviewMessage,
  formatConnectionTestMessage,
  formatNoSuitableJobsMessage,
  formatRunCompletedMessage,
  formatRunFailedMessage,
  formatUpcomingDeadlinesMessage,
} from './formatters';
import { TelegramTransport, sanitizeTelegramText } from './telegramClient';

const defaultTelegramTransport = new TelegramTransport();

function safeParseJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Checks whether a SENT notification already exists with the exact dedupeKey.
 */
async function findExistingSentDuplicate(
  channel: NotificationChannel,
  notificationType: string,
  dedupeKey: string
): Promise<{ id: string; externalId: string | null } | null> {
  const candidates = await prisma.notificationLog.findMany({
    where: {
      channel,
      notificationType,
      status: 'SENT',
      metadata: {
        contains: dedupeKey,
      },
    },
    select: {
      id: true,
      externalId: true,
      metadata: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });

  for (const row of candidates) {
    const parsed = safeParseJson<{ dedupeKey?: string }>(row.metadata);
    if (parsed?.dedupeKey === dedupeKey) {
      return { id: row.id, externalId: row.externalId };
    }
  }

  return null;
}

/**
 * Resolves a valid AutomationRun ID if one exists in SQLite so ActivityLog FK never fails.
 */
async function resolveExistingAutomationRunId(runId?: string): Promise<string | null> {
  if (!runId) return null;
  const run = await prisma.automationRun.findUnique({
    where: { id: runId },
    select: { id: true },
  });
  return run ? run.id : null;
}

/**
 * Reusable core notification dispatcher.
 * - Enforces duplicate suppression when dedupeKey is provided.
 * - Persists NotificationLog history (PENDING -> SENT | FAILED).
 * - Sanitizes errors and logs audit events safely without leaking credentials.
 */
export async function sendNotification(
  request: SendNotificationRequest,
  transport: NotificationTransport = defaultTelegramTransport
): Promise<NotificationResult> {
  const startTime = Date.now();
  const channel: NotificationChannel = request.channel || transport.channel || 'TELEGRAM';

  // 1. Prevent duplicate notifications
  if (!request.allowDuplicate && request.dedupeKey) {
    const existing = await findExistingSentDuplicate(
      channel,
      request.notificationType,
      request.dedupeKey
    );
    if (existing) {
      return {
        success: true,
        status: 'SKIPPED_DUPLICATE',
        deduplicated: true,
        notificationId: existing.id,
        externalId: existing.externalId || undefined,
        latencyMs: Date.now() - startTime,
      };
    }
  }

  const metadataPayload = {
    ...(request.metadata || {}),
    runId: request.runId || null,
    dedupeKey: request.dedupeKey || null,
  };

  // 2. Create PENDING log entry
  const logRecord = await prisma.notificationLog.create({
    data: {
      channel,
      recipient: transport.getMaskedRecipient(),
      notificationType: request.notificationType,
      title: request.title,
      message: request.message,
      metadata: JSON.stringify(metadataPayload),
      status: 'PENDING',
    },
  });

  // 3. Dispatch via configured transport
  const sendResult = await transport.send({
    title: request.title,
    message: request.message,
  });

  const latencyMs = Date.now() - startTime;
  const now = new Date();
  const validRunId = await resolveExistingAutomationRunId(request.runId);

  if (sendResult.success) {
    await prisma.notificationLog.update({
      where: { id: logRecord.id },
      data: {
        status: 'SENT',
        recipient: sendResult.recipient || logRecord.recipient,
        externalId: sendResult.externalId || null,
        sentAt: now,
        error: null,
      },
    });

    try {
      await prisma.activityLog.create({
        data: {
          automationRunId: validRunId,
          level: 'INFO',
          action: 'NOTIFICATION_SENT',
          entityType: 'NotificationLog',
          entityId: logRecord.id,
          details: JSON.stringify({
            channel,
            notificationType: request.notificationType,
            runId: request.runId || null,
            externalId: sendResult.externalId || null,
          }),
        },
      });
    } catch {
      // Never fail notification return on audit logging error
    }

    return {
      success: true,
      notificationId: logRecord.id,
      status: 'SENT',
      deduplicated: false,
      externalId: sendResult.externalId,
      latencyMs,
    };
  }

  // 4. Record failure safely
  const safeError = sanitizeTelegramText(
    sendResult.error || 'Notification delivery failed.'
  );

  await prisma.notificationLog.update({
    where: { id: logRecord.id },
    data: {
      status: 'FAILED',
      recipient: sendResult.recipient || logRecord.recipient,
      error: safeError,
    },
  });

  try {
    await prisma.activityLog.create({
      data: {
        automationRunId: validRunId,
        level: 'WARN',
        action: 'NOTIFICATION_FAILED',
        entityType: 'NotificationLog',
        entityId: logRecord.id,
        details: JSON.stringify({
          channel,
          notificationType: request.notificationType,
          runId: request.runId || null,
          error: safeError,
        }),
      },
    });
  } catch {
    // Non-blocking audit log
  }

  return {
    success: false,
    notificationId: logRecord.id,
    status: 'FAILED',
    deduplicated: false,
    error: safeError,
    latencyMs,
  };
}

/**
 * 1. Successful automation run notification.
 */
export async function notifyRunCompleted(
  payload: RunCompletedPayload,
  transport?: NotificationTransport
): Promise<NotificationResult> {
  const { title, message } = formatRunCompletedMessage(payload);
  return sendNotification(
    {
      notificationType: 'RUN_COMPLETED',
      title,
      message,
      runId: payload.runId,
      dedupeKey: `RUN_COMPLETED:${payload.runId}`,
      metadata: {
        jobsDiscovered: payload.jobsDiscovered,
        duplicatesRemoved: payload.duplicatesRemoved,
        jobsEvaluated: payload.jobsEvaluated,
        qualifiedOpportunities: payload.qualifiedOpportunities,
        applicationsPrepared: payload.applicationsPrepared,
        applicationsAwaitingReview: payload.applicationsAwaitingReview,
      },
    },
    transport
  );
}

/**
 * 2. Failed automation run notification.
 */
export async function notifyRunFailed(
  payload: RunFailedPayload,
  transport?: NotificationTransport
): Promise<NotificationResult> {
  const safePayload: RunFailedPayload = {
    ...payload,
    error: sanitizeTelegramText(payload.error),
  };
  const { title, message } = formatRunFailedMessage(safePayload);
  return sendNotification(
    {
      notificationType: 'RUN_FAILED',
      title,
      message,
      runId: payload.runId,
      dedupeKey: `RUN_FAILED:${payload.runId}`,
      metadata: {
        runType: payload.runType,
        stage: payload.stage || null,
        error: safePayload.error,
      },
    },
    transport
  );
}

/**
 * 3. No suitable jobs found notification.
 */
export async function notifyNoSuitableJobs(
  payload: NoSuitableJobsPayload,
  transport?: NotificationTransport
): Promise<NotificationResult> {
  const { title, message } = formatNoSuitableJobsMessage(payload);
  return sendNotification(
    {
      notificationType: 'NO_SUITABLE_JOBS',
      title,
      message,
      runId: payload.runId,
      dedupeKey: `NO_SUITABLE_JOBS:${payload.runId}`,
      metadata: {
        jobsDiscovered: payload.jobsDiscovered,
        duplicatesRemoved: payload.duplicatesRemoved,
        jobsEvaluated: payload.jobsEvaluated,
        minMatchScore: payload.minMatchScore ?? null,
      },
    },
    transport
  );
}

/**
 * 4. New applications awaiting review notification.
 */
export async function notifyApplicationsAwaitingReview(
  payload: ApplicationsAwaitingReviewPayload,
  transport?: NotificationTransport
): Promise<NotificationResult> {
  const { title, message } = formatApplicationsAwaitingReviewMessage(payload);
  const appIdsKey = payload.applications
    .map((a) => a.id || `${a.company}:${a.jobTitle}`)
    .sort()
    .join(',');
  const dedupeKey = payload.runId
    ? `APPLICATIONS_AWAITING_REVIEW:${payload.runId}`
    : `APPLICATIONS_AWAITING_REVIEW:${appIdsKey}`;

  return sendNotification(
    {
      notificationType: 'APPLICATIONS_AWAITING_REVIEW',
      title,
      message,
      runId: payload.runId,
      dedupeKey,
      metadata: {
        newlyPreparedCount: payload.newlyPreparedCount,
        totalAwaitingReview: payload.totalAwaitingReview,
        applicationCount: payload.applications.length,
      },
    },
    transport
  );
}

/**
 * 5. Queries active opportunities/applications with approaching deadlines and sends an alert.
 * Deduplicates by date bucket + job IDs so repeated checks on the same day do not spam.
 */
export async function checkAndNotifyUpcomingDeadlines(
  options?: {
    windowHours?: number;
    runId?: string;
    allowDuplicate?: boolean;
  },
  transport?: NotificationTransport
): Promise<{
  checkedCount: number;
  upcomingItems: UpcomingDeadlineItem[];
  notificationResult: NotificationResult | null;
}> {
  const windowHours = options?.windowHours ?? 72;
  const now = new Date();
  const windowEnd = new Date(now.getTime() + windowHours * 60 * 60 * 1000);

  const jobsWithDeadlines = await prisma.job.findMany({
    where: {
      deadline: {
        gte: now,
        lte: windowEnd,
      },
    },
    include: {
      applications: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      evaluations: {
        orderBy: { evaluatedAt: 'desc' },
        take: 1,
      },
    },
    orderBy: { deadline: 'asc' },
  });

  const terminalStatuses = new Set(['APPLIED', 'REJECTED', 'ARCHIVED', 'EXPIRED']);
  const upcomingItems: UpcomingDeadlineItem[] = [];

  for (const job of jobsWithDeadlines) {
    if (!job.deadline) continue;
    const latestApp = job.applications[0];
    const latestEval = job.evaluations[0];

    // Skip jobs that are ineligible or already terminal (applied, rejected, archived, expired)
    if (latestEval?.eligibility === 'INELIGIBLE') continue;
    if (latestApp && terminalStatuses.has(latestApp.status)) continue;

    const hoursRemaining = Math.max(
      0,
      (job.deadline.getTime() - now.getTime()) / (1000 * 60 * 60)
    );

    upcomingItems.push({
      jobId: job.id,
      applicationId: latestApp?.id || null,
      jobTitle: job.title,
      company: job.company,
      deadline: job.deadline.toISOString(),
      hoursRemaining,
      applicationStatus: latestApp?.status || null,
    });
  }

  if (upcomingItems.length === 0) {
    return {
      checkedCount: jobsWithDeadlines.length,
      upcomingItems: [],
      notificationResult: null,
    };
  }

  const { title, message } = formatUpcomingDeadlinesMessage({
    windowHours,
    items: upcomingItems,
  });

  const dateBucket = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const sortedJobIds = upcomingItems
    .map((item) => item.jobId)
    .sort()
    .join(',');
  const dedupeKey = `UPCOMING_DEADLINES:${dateBucket}:${windowHours}h:${sortedJobIds}`;

  const notificationResult = await sendNotification(
    {
      notificationType: 'UPCOMING_DEADLINES',
      title,
      message,
      runId: options?.runId,
      dedupeKey,
      allowDuplicate: options?.allowDuplicate,
      metadata: {
        windowHours,
        itemCount: upcomingItems.length,
        jobIds: upcomingItems.map((i) => i.jobId),
      },
    },
    transport
  );

  return {
    checkedCount: jobsWithDeadlines.length,
    upcomingItems,
    notificationResult,
  };
}

/**
 * Tests the Telegram Bot connection from Settings:
 * 1. Verifies token via Telegram getMe.
 * 2. Sends a live test notification message to TELEGRAM_CHAT_ID.
 * 3. Stores the outcome in NotificationLog (marked allowDuplicate: true).
 */
export async function testTelegramConnection(
  telegramTransport: TelegramTransport = defaultTelegramTransport
): Promise<TelegramConnectionTestResult> {
  const startTime = Date.now();

  const botInfo = await telegramTransport.getBotInfo();
  if (!botInfo.success) {
    // Still log failed test attempt in NotificationLog for visibility
    const failedResult = await sendNotification(
      {
        notificationType: 'CONNECTION_TEST',
        title: 'JOBPILOT AI — CONNECTION TEST',
        message: 'Connection test failed before sending message.',
        allowDuplicate: true,
      },
      {
        channel: 'TELEGRAM',
        isConfigured: () => telegramTransport.isConfigured(),
        getMaskedRecipient: () => telegramTransport.getMaskedRecipient(),
        send: async () => ({
          success: false,
          recipient: telegramTransport.getMaskedRecipient() || undefined,
          error: botInfo.error || 'Telegram getMe check failed.',
        }),
      }
    );

    return {
      success: false,
      notificationId: failedResult.notificationId,
      latencyMs: Date.now() - startTime,
      error: botInfo.error || 'Failed to verify Telegram bot token.',
    };
  }

  const { title, message } = formatConnectionTestMessage(new Date().toISOString());
  const sendResult = await sendNotification(
    {
      notificationType: 'CONNECTION_TEST',
      title,
      message,
      allowDuplicate: true,
      metadata: {
        botUsername: botInfo.username || null,
        isTest: true,
      },
    },
    telegramTransport
  );

  return {
    success: sendResult.success,
    botUsername: botInfo.username,
    botFirstName: botInfo.firstName,
    externalMessageId: sendResult.externalId,
    notificationId: sendResult.notificationId,
    latencyMs: Date.now() - startTime,
    error: sendResult.error,
  };
}

/**
 * Returns safe, credential-free Telegram configuration status and recent delivery stats.
 */
export async function getTelegramConfigStatus(
  telegramTransport: TelegramTransport = defaultTelegramTransport
): Promise<TelegramConfigStatus> {
  const [sentCount, failedCount, pendingCount] = await Promise.all([
    prisma.notificationLog.count({
      where: { channel: 'TELEGRAM', status: 'SENT' },
    }),
    prisma.notificationLog.count({
      where: { channel: 'TELEGRAM', status: 'FAILED' },
    }),
    prisma.notificationLog.count({
      where: { channel: 'TELEGRAM', status: 'PENDING' },
    }),
  ]);

  return {
    botTokenConfigured: telegramTransport.hasBotToken(),
    chatIdConfigured: telegramTransport.hasChatId(),
    isReady: telegramTransport.isConfigured(),
    maskedChatId: telegramTransport.getMaskedRecipient(),
    recentCounts: {
      sent: sentCount,
      failed: failedCount,
      pending: pendingCount,
    },
  };
}

/**
 * Retrieves stored notification history from SQLite.
 */
export async function getNotificationHistory(
  limit = 20
): Promise<NotificationHistoryEntry[]> {
  const rows = await prisma.notificationLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 100),
  });

  return rows.map((row) => {
    const parsedMeta = safeParseJson<{ runId?: string | null }>(row.metadata);
    return {
      id: row.id,
      channel: row.channel,
      recipient: row.recipient,
      notificationType: row.notificationType,
      title: row.title,
      message: row.message,
      status: row.status,
      externalId: row.externalId,
      error: row.error,
      sentAt: row.sentAt ? row.sentAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      runId: parsedMeta?.runId || null,
    };
  });
}

/**
 * Checks if Telegram credentials are configured on the server.
 */
export function isTelegramConfigured(): boolean {
  return defaultTelegramTransport.isConfigured();
}
