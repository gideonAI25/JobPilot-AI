import 'server-only';
import { prisma } from '@/lib/prisma';
import { AutomationPrefillResult } from './types';

/**
 * Persists structured, non-sensitive telemetry for browser pre-fill actions in ActivityLog.
 * Never logs candidate PII (emails, phone numbers), cookies, or browser session credentials.
 */
export async function recordBrowserAutomationResult(
  result: AutomationPrefillResult
): Promise<void> {
  try {
    const level =
      result.status === 'FAILED'
        ? 'ERROR'
        : result.status.startsWith('BLOCKED_')
        ? 'WARN'
        : 'INFO';

    await prisma.activityLog.create({
      data: {
        level,
        action: result.status.startsWith('BLOCKED_')
          ? 'BROWSER_PREFILL_BLOCKED'
          : result.success
          ? 'BROWSER_PREFILL_EXECUTED'
          : 'BROWSER_PREFILL_FAILED',
        entityType: 'Application',
        entityId: result.applicationId,
        details: JSON.stringify({
          sessionId: result.sessionId,
          platform: result.platform,
          status: result.status,
          recognizedFieldsCount: result.recognizedFieldsCount,
          filledCount: result.filledFields.length,
          skippedCount: result.skippedFields.length,
          blockedReason: result.safetyCheck.blockedReason || null,
          durationMs: result.durationMs,
          neverSubmitted: result.neverSubmittedGuarantee,
        }),
      },
    });
  } catch {
    // Non-blocking audit logging
  }
}
