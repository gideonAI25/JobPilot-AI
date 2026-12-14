import {
  RunCompletedPayload,
  RunFailedPayload,
  NoSuitableJobsPayload,
  ApplicationsAwaitingReviewPayload,
  UpcomingDeadlinesPayload,
} from './types';

export interface FormattedNotification {
  title: string;
  message: string;
}

/**
 * Formats a successful automation / job search run summary.
 */
export function formatRunCompletedMessage(
  payload: RunCompletedPayload
): FormattedNotification {
  const title = 'JOBPILOT AI — RUN COMPLETED';
  const message = [
    title,
    '',
    'Your latest job search is complete.',
    '',
    `- Jobs discovered: ${payload.jobsDiscovered}`,
    `- Duplicates removed: ${payload.duplicatesRemoved}`,
    `- Jobs evaluated: ${payload.jobsEvaluated}`,
    `- Qualified opportunities: ${payload.qualifiedOpportunities}`,
    `- Applications prepared: ${payload.applicationsPrepared}`,
    `- Applications awaiting review: ${payload.applicationsAwaitingReview}`,
    '',
    `Run ID: ${payload.runId}`,
    '',
    'Open JobPilot to review your applications.',
  ].join('\n');

  return { title, message };
}

/**
 * Formats a failed automation run notification with safe error context and Run ID.
 */
export function formatRunFailedMessage(
  payload: RunFailedPayload
): FormattedNotification {
  const title = 'JOBPILOT AI — RUN FAILED';
  const lines = [
    title,
    '',
    `An error occurred during the ${payload.runType} run.`,
    payload.stage ? `- Stage: ${payload.stage}` : null,
    `- Error: ${payload.error}`,
    '',
    `Run ID: ${payload.runId}`,
    '',
    'Open JobPilot Automation Logs to inspect details.',
  ].filter((line): line is string => line !== null);

  return { title, message: lines.join('\n') };
}

/**
 * Formats a notification when discovery/evaluation finds no suitable opportunities.
 */
export function formatNoSuitableJobsMessage(
  payload: NoSuitableJobsPayload
): FormattedNotification {
  const title = 'JOBPILOT AI — NO SUITABLE JOBS FOUND';
  const lines = [
    title,
    '',
    'Your latest job search completed, but no opportunities met your eligibility and match criteria.',
    '',
    `- Jobs discovered: ${payload.jobsDiscovered}`,
    `- Duplicates removed: ${payload.duplicatesRemoved}`,
    `- Jobs evaluated: ${payload.jobsEvaluated}`,
    '- Qualified opportunities: 0',
    '- Applications prepared: 0',
    payload.minMatchScore !== undefined
      ? `- Minimum match threshold: ${payload.minMatchScore}%`
      : null,
    '',
    `Run ID: ${payload.runId}`,
    '',
    'No applications were prepared. Check Find Jobs in JobPilot to review all evaluated listings.',
  ].filter((line): line is string => line !== null);

  return { title, message: lines.join('\n') };
}

/**
 * Formats an alert for newly prepared applications awaiting candidate review in JobPilot.
 * Strictly informational: all review, editing, and approval happen inside the dashboard.
 */
export function formatApplicationsAwaitingReviewMessage(
  payload: ApplicationsAwaitingReviewPayload
): FormattedNotification {
  const title = 'JOBPILOT AI — APPLICATIONS AWAITING REVIEW';
  const lines: string[] = [
    title,
    '',
    `${payload.newlyPreparedCount} new application(s) prepared (${payload.totalAwaitingReview} total awaiting review).`,
  ];

  if (payload.applications.length > 0) {
    lines.push('');
    for (const app of payload.applications.slice(0, 5)) {
      const scoreText =
        typeof app.matchScore === 'number' ? ` (${app.matchScore}% match)` : '';
      const eligText = app.eligibility ? ` [${app.eligibility}]` : '';
      lines.push(`- ${app.jobTitle} — ${app.company}${scoreText}${eligText}`);
    }
    if (payload.applications.length > 5) {
      lines.push(`- ...and ${payload.applications.length - 5} more`);
    }
  }

  if (payload.runId) {
    lines.push('', `Run ID: ${payload.runId}`);
  }

  lines.push(
    '',
    'Open the JobPilot dashboard to inspect tailored materials, edit documents, and approve before submitting.'
  );

  return { title, message: lines.join('\n') };
}

/**
 * Formats an alert for upcoming application deadlines.
 */
export function formatUpcomingDeadlinesMessage(
  payload: UpcomingDeadlinesPayload
): FormattedNotification {
  const title = 'JOBPILOT AI — UPCOMING APPLICATION DEADLINES';
  const lines: string[] = [
    title,
    '',
    `${payload.items.length} opportunity deadline(s) closing within ${payload.windowHours} hours:`,
    '',
  ];

  for (const item of payload.items.slice(0, 8)) {
    const deadlineDate = new Date(item.deadline).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timeLabel =
      item.hoursRemaining <= 24
        ? `${Math.max(1, Math.round(item.hoursRemaining))}h remaining`
        : `${Math.ceil(item.hoursRemaining / 24)}d remaining`;
    const statusLabel = item.applicationStatus
      ? ` [${item.applicationStatus.replace(/_/g, ' ')}]`
      : '';
    lines.push(
      `- ${item.jobTitle} — ${item.company}: ${deadlineDate} (${timeLabel})${statusLabel}`
    );
  }

  if (payload.items.length > 8) {
    lines.push(`- ...and ${payload.items.length - 8} more`);
  }

  lines.push('', 'Open JobPilot to complete review before these deadlines pass.');

  return { title, message: lines.join('\n') };
}

/**
 * Formats the Settings connection test message.
 */
export function formatConnectionTestMessage(timestampIso: string): FormattedNotification {
  const title = 'JOBPILOT AI — CONNECTION TEST';
  const message = [
    title,
    '',
    'Your Telegram Bot notification channel is connected and working properly.',
    `Timestamp: ${timestampIso}`,
    '',
    'Notifications will alert you about discovery runs, pending reviews, and deadlines. All reviews and edits stay inside the JobPilot dashboard.',
  ].join('\n');

  return { title, message };
}
