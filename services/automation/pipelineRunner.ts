import 'server-only';
import { prisma } from '@/lib/prisma';
import { executeDiscovery } from '@/services/discovery';
import { evaluateJob } from '@/services/evaluation';
import { selectOpportunitiesForPreparation } from '@/services/selection';
import { generateTailoredCV } from '@/services/cvGeneration';
import { generateTailoredCoverLetter } from '@/services/coverLetter';
import { generateApplicationScreeningAnswers } from '@/services/screeningAnswers';
import { transitionApplicationStatus } from '@/services/server/applicationService';
import { getOrCreatePrimaryProfile } from '@/services/server/profileDbService';
import {
  isTelegramConfigured,
  notifyRunCompleted,
  notifyRunFailed,
  notifyNoSuitableJobs,
  notifyApplicationsAwaitingReview,
  checkAndNotifyUpcomingDeadlines,
} from '@/services/notifications';
import { withRetry, sleep } from '@/services/ai/utils/retryHandler';
import { sanitizeError } from '@/services/ai/utils/sanitizer';
import {
  acquireAutomationLock,
  attachRunIdToLock,
  releaseAutomationLock,
} from './runLockService';
import {
  AutomationTrigger,
  PipelineRunOptions,
  PipelineRunReport,
} from './types';

function logProgress(
  options: PipelineRunOptions,
  stage: string,
  message: string
): void {
  if (options.onProgress) {
    options.onProgress(stage, message);
  }
}

/**
 * Executes the full JobPilot background automation pipeline independently of the dashboard:
 * 1. Acquire overlap lock & recover interrupted runs
 * 2. Start AutomationRun record
 * 3. Discover, normalize, and deduplicate jobs
 * 4. Evaluate new opportunities (preserving partial progress & respecting rate limits)
 * 5. Identify eligible & suitable jobs, rank, and select up to 3
 * 6. Generate tailored CV, cover letter, and screening answers
 * 7. Save prepared applications into PENDING_REVIEW queue (leaving prior pending apps untouched)
 * 8. Send Telegram notifications (with deduplication & Run ID)
 * 9. Record final completion statistics & release lock
 */
export async function runAutomationPipeline(
  options: PipelineRunOptions = {}
): Promise<PipelineRunReport> {
  const startTime = new Date();
  const trigger: AutomationTrigger = options.trigger || 'MANUAL';
  const maxEvaluationsPerRun = options.maxEvaluationsPerRun ?? 25;
  const evaluationDelayMs = options.evaluationDelayMs ?? 1000;
  const generationDelayMs = options.generationDelayMs ?? 800;
  const maxSelectionLimit = options.selectionConfig?.maxSelectionLimit ?? 3;

  const report: PipelineRunReport = {
    automationRunId: '',
    status: 'FAILED',
    trigger,
    startTime,
    completionTime: startTime,
    durationMs: 0,
    staleRunsRecovered: 0,
    discovery: {
      executed: !options.skipDiscovery,
      sourcesPolled: 0,
      rawFetched: 0,
      duplicatesRemoved: 0,
      invalidSkipped: 0,
      newJobsSaved: 0,
      savedJobIds: [],
      errors: [],
    },
    evaluation: {
      jobsFoundToEvaluate: 0,
      evaluatedCount: 0,
      eligibleCount: 0,
      unclearCount: 0,
      ineligibleCount: 0,
      rateLimitRetries: 0,
      errors: [],
    },
    selection: {
      totalEvaluatedConsidered: 0,
      qualifiedCount: 0,
      selectedCount: 0,
      configuredLimit: maxSelectionLimit,
      selectedJobIds: [],
      recoveredPreparingCount: 0,
    },
    preparation: {
      applicationsAttempted: 0,
      applicationsPrepared: 0,
      cvGeneratedCount: 0,
      coverLetterGeneratedCount: 0,
      answersGeneratedCount: 0,
      movedToReviewQueueCount: 0,
      preparedApplicationIds: [],
      errors: [],
    },
    notifications: {
      attempted: false,
      summarySent: false,
      reviewAlertSent: false,
      noJobsAlertSent: false,
      failureAlertSent: false,
      deadlineAlertSent: false,
      deduplicatedCount: 0,
      errors: [],
    },
    errors: [],
  };

  // Guard: Respect AutomationSettings.isEnabled for scheduled runs (manual/CLI triggers remain explicit)
  if (trigger === 'SCHEDULED_CRON') {
    const settings = await prisma.automationSettings.findUnique({
      where: { id: 'default' },
      select: { isEnabled: true },
    });
    if (settings && !settings.isEnabled) {
      report.status = 'SKIPPED_DISABLED';
      report.overlapReason = 'Scheduled automation is currently disabled in JobPilot Settings.';
      report.completionTime = new Date();
      report.durationMs = report.completionTime.getTime() - startTime.getTime();
      report.automationRunId = 'skipped_disabled';

      try {
        await prisma.activityLog.create({
          data: {
            level: 'INFO',
            action: 'AUTOMATION_SCHEDULED_RUN_SKIPPED_DISABLED',
            entityType: 'AutomationSettings',
            entityId: 'default',
            details: JSON.stringify({ trigger }),
          },
        });
      } catch {}

      logProgress(options, 'SCHEDULE', 'Skipped scheduled run because automation is disabled.');
      return report;
    }
  }

  // STEP 0: Acquire Overlap Lock & Recover Stale Interrupted Runs
  const lock = await acquireAutomationLock({
    trigger,
    staleLockTimeoutMs: options.staleLockTimeoutMs,
    lockFilePath: options.lockFilePath,
  });

  report.staleRunsRecovered = lock.staleRunsRecovered;

  if (!lock.acquired) {
    report.status = 'SKIPPED_OVERLAP';
    report.overlapReason = lock.reason || 'Another automation run is active.';
    report.completionTime = new Date();
    report.durationMs = report.completionTime.getTime() - startTime.getTime();
    report.automationRunId = lock.activeRunId || 'skipped_overlap';

    try {
      await prisma.activityLog.create({
        data: {
          level: 'WARN',
          action: 'AUTOMATION_RUN_OVERLAP_SKIPPED',
          entityType: 'AutomationRun',
          entityId: lock.activeRunId || null,
          details: JSON.stringify({
            trigger,
            reason: report.overlapReason,
            staleRunsRecovered: report.staleRunsRecovered,
          }),
        },
      });
    } catch {}

    logProgress(options, 'LOCK', `Skipped run due to active overlap: ${report.overlapReason}`);
    return report;
  }

  let masterRunId = '';

  try {
    // STEP 1: Start AutomationRun
    logProgress(options, 'START', `Starting FULL_PIPELINE run (trigger: ${trigger})...`);

    const masterRun = await prisma.automationRun.create({
      data: {
        runType: 'FULL_PIPELINE',
        status: 'RUNNING',
        trigger,
        startTime,
      },
    });
    masterRunId = masterRun.id;
    report.automationRunId = masterRun.id;
    attachRunIdToLock(lock.lockPath, masterRun.id);

    try {
      await prisma.activityLog.create({
        data: {
          automationRunId: masterRun.id,
          level: 'INFO',
          action: 'AUTOMATION_PIPELINE_STARTED',
          entityType: 'AutomationRun',
          entityId: masterRun.id,
          details: JSON.stringify({
            trigger,
            staleRunsRecovered: report.staleRunsRecovered,
            maxSelectionLimit,
            maxEvaluationsPerRun,
          }),
        },
      });
    } catch {}

    // Resolve Candidate Profile (verified source of truth)
    const profile = options.profileId
      ? await prisma.candidateProfile.findUnique({ where: { id: options.profileId } })
      : await getOrCreatePrimaryProfile();

    if (!profile) {
      throw new Error('No verified candidate profile found for automation pipeline.');
    }

    // STEP 2 & 3: Discover, Normalize & Deduplicate Jobs
    if (!options.skipDiscovery) {
      logProgress(options, 'DISCOVERY', 'Polling permitted job sources and deduplicating...');
      try {
        const discoveryReport = await withRetry(
          async () =>
            executeDiscovery(options.adapters, {
              ...(options.discoveryOptions || {}),
              automationRunId: masterRun.id,
              notify: false,
            }),
          { maxRetries: 2, initialDelayMs: 1500, maxDelayMs: 6000 },
          (attempt, err, delayMs) => {
            logProgress(
              options,
              'DISCOVERY',
              `Retry #${attempt} after discovery error (${sanitizeError(err)}) in ${delayMs}ms...`
            );
          }
        );

        report.discovery.sourcesPolled = discoveryReport.sourcesPolled;
        report.discovery.rawFetched = discoveryReport.totalRawFetched;
        report.discovery.duplicatesRemoved = discoveryReport.duplicatesSkipped.total;
        report.discovery.invalidSkipped = discoveryReport.invalidJobsSkipped;
        report.discovery.newJobsSaved = discoveryReport.newJobsSaved;
        report.discovery.savedJobIds = discoveryReport.savedJobIds;
        report.discovery.errors = discoveryReport.errors;

        for (const dErr of discoveryReport.errors) {
          report.errors.push(`[Discovery] ${dErr}`);
        }
      } catch (discErr: any) {
        const safeMsg = sanitizeError(discErr);
        report.discovery.errors.push(safeMsg);
        report.errors.push(`[Discovery] ${safeMsg}`);
        logProgress(options, 'DISCOVERY', `Discovery encountered error: ${safeMsg}`);
      }

      // Persist discovery progress immediately
      await prisma.automationRun.update({
        where: { id: masterRun.id },
        data: {
          discoveredJobs: report.discovery.rawFetched,
          duplicatesRemoved: report.discovery.duplicatesRemoved,
        },
      });
    } else {
      logProgress(options, 'DISCOVERY', 'Discovery skipped by option; evaluating existing backlog.');
    }

    // STEP 4: Evaluate New Opportunities (and any backlog lacking evaluations)
    logProgress(options, 'EVALUATION', 'Finding unevaluated opportunities...');
    const now = new Date();
    const unevaluatedJobs = await prisma.job.findMany({
      where: {
        AND: [
          {
            evaluations: {
              none: { profileId: profile.id },
            },
          },
          {
            OR: [{ deadline: null }, { deadline: { gt: now } }],
          },
        ],
      },
      orderBy: { discoveredAt: 'desc' },
      take: maxEvaluationsPerRun,
      select: { id: true, title: true, company: true },
    });

    // Prioritize freshly discovered jobs first
    const savedIdSet = new Set(report.discovery.savedJobIds);
    unevaluatedJobs.sort((a, b) => {
      const aNew = savedIdSet.has(a.id) ? 0 : 1;
      const bNew = savedIdSet.has(b.id) ? 0 : 1;
      return aNew - bNew;
    });

    report.evaluation.jobsFoundToEvaluate = unevaluatedJobs.length;
    logProgress(
      options,
      'EVALUATION',
      `Evaluating ${unevaluatedJobs.length} job(s) against candidate profile...`
    );

    for (let i = 0; i < unevaluatedJobs.length; i++) {
      const targetJob = unevaluatedJobs[i];
      try {
        const evalResult = await withRetry(
          async () =>
            evaluateJob(targetJob.id, {
              profileId: profile.id,
              aiProviderId: options.aiProviderId,
            }),
          { maxRetries: 2, initialDelayMs: 1500, maxDelayMs: 8000 },
          (attempt, err, delayMs) => {
            const msg = sanitizeError(err).toLowerCase();
            if (msg.includes('429') || msg.includes('quota') || msg.includes('rate')) {
              report.evaluation.rateLimitRetries++;
            }
            logProgress(
              options,
              'EVALUATION',
              `Retry #${attempt} evaluating "${targetJob.title}" in ${delayMs}ms...`
            );
          }
        );

        report.evaluation.evaluatedCount++;
        if (evalResult.eligibility === 'ELIGIBLE') {
          report.evaluation.eligibleCount++;
        } else if (evalResult.eligibility === 'UNCLEAR') {
          report.evaluation.unclearCount++;
        } else {
          report.evaluation.ineligibleCount++;
        }

        // Persist incremental evaluation progress so crashes preserve work
        await prisma.automationRun.update({
          where: { id: masterRun.id },
          data: { evaluatedJobs: report.evaluation.evaluatedCount },
        });
      } catch (evalErr: any) {
        const safeMsg = sanitizeError(evalErr);
        report.evaluation.errors.push(`"${targetJob.title}": ${safeMsg}`);
        report.errors.push(`[Evaluation] "${targetJob.title}": ${safeMsg}`);
      }

      if (evaluationDelayMs > 0 && i < unevaluatedJobs.length - 1) {
        await sleep(evaluationDelayMs);
      }
    }

    // Check for any applications interrupted mid-preparation in a previous run (crash recovery)
    const recoveredPreparingApps = await prisma.application.findMany({
      where: { status: 'PREPARING' },
      select: { id: true, jobId: true },
    });
    report.selection.recoveredPreparingCount = recoveredPreparingApps.length;

    // STEP 5, 6 & 7: Identify Eligible & Suitable Jobs, Rank & Select Up to 3
    logProgress(
      options,
      'SELECTION',
      `Ranking evaluated opportunities (max limit: ${maxSelectionLimit})...`
    );

    const selectionResult = await selectOpportunitiesForPreparation({
      profileId: profile.id,
      config: {
        maxSelectionLimit,
        ...options.selectionConfig,
      },
      automationRunId: masterRun.id,
      trigger,
      finalizeRun: false,
      notify: false,
    });

    report.selection.totalEvaluatedConsidered = selectionResult.totalEvaluatedConsidered;
    report.selection.qualifiedCount = selectionResult.totalQualified;
    report.selection.selectedCount = selectionResult.selectedCount;
    report.selection.configuredLimit = selectionResult.configuredLimit;
    report.selection.selectedJobIds = selectionResult.selectedOpportunities.map((o) => o.jobId);

    // Build deduplicated preparation target list (new selections + any interrupted PREPARING apps)
    const targetAppIdsSet = new Set<string>();
    for (const opp of selectionResult.selectedOpportunities) {
      if (opp.applicationId) {
        targetAppIdsSet.add(opp.applicationId);
      }
    }
    for (const recApp of recoveredPreparingApps) {
      targetAppIdsSet.add(recApp.id);
    }

    const targetAppIds = Array.from(targetAppIdsSet);
    report.preparation.applicationsAttempted = targetAppIds.length;

    // STEP 8 & 9: Generate Application Materials & Move to PENDING_REVIEW Queue
    const preparedSummaries: Array<{
      id: string;
      jobTitle: string;
      company: string;
      matchScore: number | null;
      eligibility: string | null;
    }> = [];

    for (let idx = 0; idx < targetAppIds.length; idx++) {
      const appId = targetAppIds[idx];
      try {
        const appRecord = await prisma.application.findUnique({
          where: { id: appId },
          include: {
            job: {
              include: {
                evaluations: {
                  where: { profileId: profile.id },
                  orderBy: { evaluatedAt: 'desc' },
                  take: 1,
                },
              },
            },
            generatedDocuments: {
              select: { id: true, documentType: true },
            },
          },
        });

        if (!appRecord || !appRecord.job) continue;

        // Guard: Never touch applications already reviewed, approved, applied, rejected, or archived
        if (
          ['PENDING_REVIEW', 'APPROVED', 'READY_TO_SUBMIT', 'APPLIED', 'REJECTED', 'ARCHIVED'].includes(
            appRecord.status
          )
        ) {
          continue;
        }

        const existingDocTypes = new Set(
          appRecord.generatedDocuments.map((d) => d.documentType)
        );

        logProgress(
          options,
          'PREPARATION',
          `Preparing materials for "${appRecord.job.title}" at ${appRecord.job.company}...`
        );

        // 8A. Tailored CV
        if (!existingDocTypes.has('TAILORED_RESUME')) {
          const cvRes = await withRetry(
            async () =>
              generateTailoredCV(appId, { providerId: options.aiProviderId }),
            { maxRetries: 2, initialDelayMs: 1200, maxDelayMs: 6000 }
          );
          if (cvRes.success) {
            report.preparation.cvGeneratedCount++;
          } else if (cvRes.error) {
            report.preparation.errors.push(`[CV ${appId}] ${cvRes.error}`);
            report.errors.push(`[Preparation CV] ${cvRes.error}`);
          }
          if (generationDelayMs > 0) await sleep(generationDelayMs);
        }

        // 8B. Tailored Cover Letter
        if (!existingDocTypes.has('COVER_LETTER')) {
          const clRes = await withRetry(
            async () =>
              generateTailoredCoverLetter(appId, { providerId: options.aiProviderId }),
            { maxRetries: 2, initialDelayMs: 1200, maxDelayMs: 6000 }
          );
          if (clRes.success) {
            report.preparation.coverLetterGeneratedCount++;
          } else if (clRes.error) {
            report.preparation.errors.push(`[Cover Letter ${appId}] ${clRes.error}`);
            report.errors.push(`[Preparation Cover Letter] ${clRes.error}`);
          }
          if (generationDelayMs > 0) await sleep(generationDelayMs);
        }

        // 8C. Screening Answers
        if (!existingDocTypes.has('APPLICATION_ANSWERS')) {
          const ansRes = await withRetry(
            async () =>
              generateApplicationScreeningAnswers(appId, {
                providerId: options.aiProviderId,
              }),
            { maxRetries: 2, initialDelayMs: 1200, maxDelayMs: 6000 }
          );
          if (ansRes.success) {
            report.preparation.answersGeneratedCount++;
          } else if (ansRes.error) {
            report.preparation.errors.push(`[Screening Answers ${appId}] ${ansRes.error}`);
            report.errors.push(`[Preparation Answers] ${ansRes.error}`);
          }
        }

        // STEP 9: Save Application into PENDING_REVIEW Queue
        const transitionRes = await transitionApplicationStatus(appId, {
          targetStatus: 'PENDING_REVIEW',
        });

        if (transitionRes.success) {
          report.preparation.movedToReviewQueueCount++;
          report.preparation.applicationsPrepared++;
          report.preparation.preparedApplicationIds.push(appId);

          const latestEval = appRecord.job.evaluations[0];
          preparedSummaries.push({
            id: appId,
            jobTitle: appRecord.job.title,
            company: appRecord.job.company,
            matchScore: latestEval?.overallMatchScore ?? null,
            eligibility: latestEval?.eligibility ?? null,
          });

          // Increment prepared count on AutomationRun incrementally
          await prisma.automationRun.update({
            where: { id: masterRun.id },
            data: { preparedApplications: report.preparation.applicationsPrepared },
          });
        } else if (transitionRes.error) {
          report.preparation.errors.push(`[Queue ${appId}] ${transitionRes.error}`);
          report.errors.push(`[Queue Transition] ${transitionRes.error}`);
        }
      } catch (prepErr: any) {
        const safeMsg = sanitizeError(prepErr);
        report.preparation.errors.push(`[App ${appId}] ${safeMsg}`);
        report.errors.push(`[Preparation] ${safeMsg}`);
      }
    }

    // Determine Final Pipeline Status before Notification
    const discoveryCompletelyFailed =
      !options.skipDiscovery &&
      report.discovery.sourcesPolled > 0 &&
      report.discovery.newJobsSaved === 0 &&
      report.discovery.rawFetched === 0 &&
      report.discovery.errors.length > 0;

    if (discoveryCompletelyFailed && report.evaluation.evaluatedCount === 0 && report.preparation.applicationsPrepared === 0) {
      report.status = 'FAILED';
    } else if (report.errors.length > 0) {
      report.status = 'PARTIAL_SUCCESS';
    } else {
      report.status = 'COMPLETED';
    }

    // STEP 10: Send Telegram Notification (with Run ID & Deduplication)
    const shouldNotify =
      options.notifyTelegram !== undefined
        ? options.notifyTelegram
        : Boolean(options.notificationTransport) || isTelegramConfigured();

    if (shouldNotify) {
      report.notifications.attempted = true;
      logProgress(options, 'NOTIFY', 'Dispatching Telegram notification summary...');

      const totalAwaitingReview = await prisma.application.count({
        where: { status: 'PENDING_REVIEW' },
      });

      const transport = options.notificationTransport;

      try {
        if (report.status === 'FAILED') {
          const failRes = await notifyRunFailed(
            {
              runId: masterRun.id,
              runType: 'FULL_PIPELINE',
              stage: 'Discovery / Pipeline Execution',
              error: report.errors.slice(0, 3).join('; ') || 'Automation pipeline failed.',
            },
            transport
          );
          if (failRes.deduplicated) report.notifications.deduplicatedCount++;
          else if (failRes.success) report.notifications.failureAlertSent = true;
          else if (failRes.error) report.notifications.errors.push(failRes.error);
        } else if (
          report.selection.qualifiedCount === 0 &&
          report.preparation.applicationsPrepared === 0
        ) {
          const noJobsRes = await notifyNoSuitableJobs(
            {
              runId: masterRun.id,
              jobsDiscovered: report.discovery.rawFetched,
              duplicatesRemoved: report.discovery.duplicatesRemoved,
              jobsEvaluated: report.evaluation.evaluatedCount,
              minMatchScore: options.selectionConfig?.minMatchScore ?? 50,
            },
            transport
          );
          if (noJobsRes.deduplicated) report.notifications.deduplicatedCount++;
          else if (noJobsRes.success) report.notifications.noJobsAlertSent = true;
          else if (noJobsRes.error) report.notifications.errors.push(noJobsRes.error);
        } else {
          const summaryRes = await notifyRunCompleted(
            {
              runId: masterRun.id,
              jobsDiscovered: report.discovery.rawFetched,
              duplicatesRemoved: report.discovery.duplicatesRemoved,
              jobsEvaluated: report.evaluation.evaluatedCount,
              qualifiedOpportunities: report.selection.qualifiedCount,
              applicationsPrepared: report.preparation.applicationsPrepared,
              applicationsAwaitingReview: totalAwaitingReview,
            },
            transport
          );
          if (summaryRes.deduplicated) report.notifications.deduplicatedCount++;
          else if (summaryRes.success) report.notifications.summarySent = true;
          else if (summaryRes.error) report.notifications.errors.push(summaryRes.error);

          if (preparedSummaries.length > 0) {
            const revRes = await notifyApplicationsAwaitingReview(
              {
                runId: masterRun.id,
                newlyPreparedCount: preparedSummaries.length,
                totalAwaitingReview,
                applications: preparedSummaries,
              },
              transport
            );
            if (revRes.deduplicated) report.notifications.deduplicatedCount++;
            else if (revRes.success) report.notifications.reviewAlertSent = true;
            else if (revRes.error) report.notifications.errors.push(revRes.error);
          }
        }

        if (options.checkDeadlines !== false) {
          const deadlineRes = await checkAndNotifyUpcomingDeadlines(
            {
              windowHours: options.deadlineWindowHours ?? 72,
              runId: masterRun.id,
            },
            transport
          );
          if (deadlineRes.notificationResult?.deduplicated) {
            report.notifications.deduplicatedCount++;
          } else if (deadlineRes.notificationResult?.success) {
            report.notifications.deadlineAlertSent = true;
          } else if (deadlineRes.notificationResult?.error) {
            report.notifications.errors.push(deadlineRes.notificationResult.error);
          }
        }
      } catch (notifErr: any) {
        const safeMsg = sanitizeError(notifErr);
        report.notifications.errors.push(safeMsg);
      }
    }

    // STEP 11: Record Completion Statistics on AutomationRun
    const completionTime = new Date();
    report.completionTime = completionTime;
    report.durationMs = completionTime.getTime() - startTime.getTime();

    await prisma.automationRun.update({
      where: { id: masterRun.id },
      data: {
        status: report.status,
        completionTime,
        discoveredJobs: report.discovery.rawFetched,
        duplicatesRemoved: report.discovery.duplicatesRemoved,
        evaluatedJobs: report.evaluation.evaluatedCount,
        qualifiedJobs: report.selection.qualifiedCount,
        preparedApplications: report.preparation.applicationsPrepared,
        errors: report.errors.length > 0 ? JSON.stringify(report.errors) : null,
      },
    });

    try {
      await prisma.activityLog.create({
        data: {
          automationRunId: masterRun.id,
          level: report.status === 'FAILED' ? 'ERROR' : report.errors.length > 0 ? 'WARN' : 'INFO',
          action: 'AUTOMATION_PIPELINE_COMPLETED',
          entityType: 'AutomationRun',
          entityId: masterRun.id,
          details: JSON.stringify({
            status: report.status,
            trigger,
            durationMs: report.durationMs,
            discovered: report.discovery.rawFetched,
            duplicatesRemoved: report.discovery.duplicatesRemoved,
            newJobsSaved: report.discovery.newJobsSaved,
            evaluated: report.evaluation.evaluatedCount,
            qualified: report.selection.qualifiedCount,
            preparedApplications: report.preparation.applicationsPrepared,
          }),
        },
      });
    } catch {}

    logProgress(
      options,
      'COMPLETE',
      `Pipeline finished (${report.status}) in ${(report.durationMs / 1000).toFixed(1)}s.`
    );

    return report;
  } catch (fatalErr: any) {
    const safeMsg = sanitizeError(fatalErr);
    report.status = 'FAILED';
    report.errors.push(`[Fatal] ${safeMsg}`);
    report.completionTime = new Date();
    report.durationMs = report.completionTime.getTime() - startTime.getTime();

    if (masterRunId) {
      await prisma.automationRun
        .update({
          where: { id: masterRunId },
          data: {
            status: 'FAILED',
            completionTime: report.completionTime,
            discoveredJobs: report.discovery.rawFetched,
            evaluatedJobs: report.evaluation.evaluatedCount,
            qualifiedJobs: report.selection.qualifiedCount,
            preparedApplications: report.preparation.applicationsPrepared,
            errors: JSON.stringify(report.errors),
          },
        })
        .catch(() => {});

      const shouldNotify =
        options.notifyTelegram !== undefined
          ? options.notifyTelegram
          : Boolean(options.notificationTransport) || isTelegramConfigured();

      if (shouldNotify) {
        await notifyRunFailed(
          {
            runId: masterRunId,
            runType: 'FULL_PIPELINE',
            stage: 'Pipeline Execution',
            error: safeMsg,
          },
          options.notificationTransport
        ).catch(() => {});
      }
    }

    return report;
  } finally {
    releaseAutomationLock(lock.lockPath);
  }
}
