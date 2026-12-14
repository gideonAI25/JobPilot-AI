import fs from 'fs';
import path from 'path';
import { prisma } from '../lib/prisma';
import {
  runAutomationPipeline,
  getNextWATRunTime,
  formatDateInWAT,
  acquireAutomationLock,
  releaseAutomationLock,
} from '../services/automation';
import { TelegramTransport } from '../services/notifications';
import { JobSourceAdapter, RawJobPosting } from '../services/discovery/types';

const createdJobIds: string[] = [];
const createdAppIds: string[] = [];
const createdRunIds: string[] = [];
const createdNotificationIds: string[] = [];
const tempLockFiles: string[] = [];

function createSamplePipelineAdapter(batchTag: string): JobSourceAdapter {
  const sampleJobs: RawJobPosting[] = [
    {
      externalId: `auto-${batchTag}-1`,
      title: 'Junior AI Automation Engineer',
      company: `AutomationWorks ${batchTag}`,
      description:
        'Worldwide remote position open to candidates in Nigeria and globally. Seeking Python, TypeScript, Next.js, and Gemini API experience for building autonomous workflows.',
      url: `https://jobs.example.com/auto-${batchTag}-1`,
      applicationUrl: `https://jobs.example.com/auto-${batchTag}-1/apply`,
      location: 'Remote (Worldwide)',
      workArrangement: 'remote',
      employmentType: 'full-time',
      experienceLevel: 'Junior',
      skills: ['TypeScript', 'Next.js', 'Python', 'Gemini API'],
      salary: '$65,000 - $85,000',
      postedAt: new Date().toISOString(),
    },
    {
      externalId: `auto-${batchTag}-2`,
      title: 'Entry-Level AI Agent Developer',
      company: `Synapse Agents ${batchTag}`,
      description:
        'Work from anywhere worldwide (Nigeria welcome). Build multi-agent workflows with TypeScript, Node.js, React, and structured LLM APIs.',
      url: `https://jobs.example.com/auto-${batchTag}-2`,
      location: 'Worldwide Remote',
      workArrangement: 'remote',
      employmentType: 'full-time',
      experienceLevel: 'Junior',
      skills: ['TypeScript', 'React', 'Node.js', 'SQLite'],
      postedAt: new Date().toISOString(),
    },
    {
      externalId: `auto-${batchTag}-3`,
      title: 'AI Workflow Engineer (Remote Global)',
      company: `Orbit Systems ${batchTag}`,
      description:
        'Remote international role accepting engineers globally including Nigeria. Focus on TypeScript, Next.js, and automated data pipelines.',
      url: `https://jobs.example.com/auto-${batchTag}-3`,
      location: 'Remote - Global',
      workArrangement: 'remote',
      employmentType: 'full-time',
      experienceLevel: 'Mid-Level',
      skills: ['TypeScript', 'Next.js', 'Prisma'],
      postedAt: new Date().toISOString(),
    },
    {
      externalId: `auto-${batchTag}-4`,
      title: 'Remote Junior Software & AI Engineer',
      company: `Atlas Labs ${batchTag}`,
      description:
        'Global remote opportunity open worldwide. Build backend APIs and AI integrations using Python and TypeScript.',
      url: `https://jobs.example.com/auto-${batchTag}-4`,
      location: 'Anywhere in the world',
      workArrangement: 'remote',
      employmentType: 'full-time',
      experienceLevel: 'Junior',
      skills: ['Python', 'TypeScript'],
      postedAt: new Date().toISOString(),
    },
    // Duplicate of item 1 (same URL)
    {
      externalId: `auto-${batchTag}-dup`,
      title: 'Junior AI Automation Engineer',
      company: `AutomationWorks ${batchTag}`,
      description: 'Duplicate feed entry for deduplication check.',
      url: `https://jobs.example.com/auto-${batchTag}-1`,
      location: 'Remote (Worldwide)',
      workArrangement: 'remote',
    },
    // Clearly ineligible US-only role
    {
      externalId: `auto-${batchTag}-usonly`,
      title: 'AI Platform Engineer (US Citizens Only)',
      company: `Federal AI ${batchTag}`,
      description:
        'Strictly US Only. Must have active US work authorization and live inside the United States. No international contractors.',
      url: `https://jobs.example.com/auto-${batchTag}-usonly`,
      location: 'US Only',
      workArrangement: 'remote',
      employmentType: 'full-time',
      skills: ['Python', 'TypeScript'],
      postedAt: new Date().toISOString(),
    },
  ];

  return {
    metadata: {
      id: `test-pipeline-${batchTag}`,
      name: `Test Pipeline Feed ${batchTag}`,
      type: 'mock',
      baseUrl: 'https://jobs.example.com',
    },
    async fetchJobs() {
      return {
        success: true,
        rawJobs: sampleJobs,
        totalFetched: sampleJobs.length,
        fetchedAt: new Date(),
      };
    },
  };
}

function createFailingAdapter(batchTag: string): JobSourceAdapter {
  return {
    metadata: {
      id: `test-failing-${batchTag}`,
      name: `Failing Feed ${batchTag}`,
      type: 'mock',
      baseUrl: 'https://broken.example.com',
    },
    async fetchJobs() {
      return {
        success: false,
        rawJobs: [],
        totalFetched: 0,
        error: 'Upstream 503 Service Unavailable',
        fetchedAt: new Date(),
      };
    },
  };
}

function createMockTelegramTransport(): {
  transport: TelegramTransport;
  sentMessages: string[];
} {
  const sentMessages: string[] = [];
  let msgSeq = 900;

  const transport = new TelegramTransport({
    credentials: {
      botToken: '123456789:AAFakeAutomationTestToken_0987654321',
      chatId: '9988776655',
    },
    fetchFn: (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/getMe')) {
        return new Response(
          JSON.stringify({ ok: true, result: { id: 1, is_bot: true, username: 'jobpilot_auto_bot' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      if (parsedBody.text) sentMessages.push(parsedBody.text);
      msgSeq++;
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: msgSeq } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch,
  });

  return { transport, sentMessages };
}

async function runPhase8Tests() {
  console.log('================================================================');
  console.log(' PHASE 8: STANDALONE AUTOMATION RUNNER PIPELINE TESTS           ');
  console.log('================================================================\n');

  const batchTag = Date.now().toString();
  const lockPath = path.join(process.cwd(), 'storage', 'locks', `test-lock-${batchTag}.lock`);
  tempLockFiles.push(lockPath);

  try {
    // -----------------------------------------------------------------
    // TEST 1: WAT (9 AM / 3 PM / 9 PM Nigeria Time) Schedule Calculation
    // -----------------------------------------------------------------
    console.log('[TEST 1] Verifying Nigeria (WAT = UTC+1) 3x Daily Schedule Calculations...');

    // 07:30 UTC = 08:30 AM WAT -> Next should be 09:00 AM WAT same day (08:00 UTC)
    const before9Wat = new Date(Date.UTC(2026, 11, 14, 7, 30, 0));
    const slot1 = getNextWATRunTime(before9Wat);
    if (slot1.getUTCHours() !== 8 || slot1.getUTCDate() !== 14) {
      throw new Error(`Expected 09:00 WAT (08:00 UTC), got ${slot1.toISOString()}`);
    }

    // 10:00 UTC = 11:00 AM WAT -> Next should be 3:00 PM WAT same day (14:00 UTC)
    const before3Wat = new Date(Date.UTC(2026, 11, 14, 10, 0, 0));
    const slot2 = getNextWATRunTime(before3Wat);
    if (slot2.getUTCHours() !== 14 || slot2.getUTCDate() !== 14) {
      throw new Error(`Expected 15:00 WAT (14:00 UTC), got ${slot2.toISOString()}`);
    }

    // 16:00 UTC = 05:00 PM WAT -> Next should be 9:00 PM WAT same day (20:00 UTC)
    const before9PmWat = new Date(Date.UTC(2026, 11, 14, 16, 0, 0));
    const slot3 = getNextWATRunTime(before9PmWat);
    if (slot3.getUTCHours() !== 20 || slot3.getUTCDate() !== 14) {
      throw new Error(`Expected 21:00 WAT (20:00 UTC), got ${slot3.toISOString()}`);
    }

    // 21:30 UTC = 10:30 PM WAT -> Next should be 9:00 AM WAT tomorrow (Dec 15, 08:00 UTC)
    const after9PmWat = new Date(Date.UTC(2026, 11, 14, 21, 30, 0));
    const slot4 = getNextWATRunTime(after9PmWat);
    if (slot4.getUTCHours() !== 8 || slot4.getUTCDate() !== 15) {
      throw new Error(`Expected next day 09:00 WAT, got ${slot4.toISOString()}`);
    }

    console.log(`  ✓ 08:30 AM WAT -> ${formatDateInWAT(slot1)}`);
    console.log(`  ✓ 11:00 AM WAT -> ${formatDateInWAT(slot2)}`);
    console.log(`  ✓ 05:00 PM WAT -> ${formatDateInWAT(slot3)}`);
    console.log(`  ✓ 10:30 PM WAT -> ${formatDateInWAT(slot4)}`);

    // -----------------------------------------------------------------
    // TEST 2: Full 11-Step End-to-End Pipeline Execution & Protection of Existing Pending Apps
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Running Full 11-Step Pipeline (with Pre-Existing Pending App Guard)...');

    const preExistingJob = await prisma.job.create({
      data: {
        title: 'Pre-Existing Pending Role',
        company: 'Legacy Pending Co',
        description: 'Already awaiting candidate review.',
        url: `https://jobs.example.com/pre-existing-${batchTag}`,
        location: 'Remote',
      },
    });
    createdJobIds.push(preExistingJob.id);

    const preExistingNote = 'DO NOT OVERWRITE THIS PENDING REVIEW APPLICATION';
    const preExistingApp = await prisma.application.create({
      data: {
        jobId: preExistingJob.id,
        status: 'PENDING_REVIEW',
        notes: preExistingNote,
      },
    });
    createdAppIds.push(preExistingApp.id);

    const { transport: mockTelegram, sentMessages } = createMockTelegramTransport();

    const pipelineReport = await runAutomationPipeline({
      trigger: 'CLI',
      adapters: [createSamplePipelineAdapter(batchTag)],
      maxEvaluationsPerRun: 10,
      evaluationDelayMs: 0,
      generationDelayMs: 0,
      selectionConfig: { maxSelectionLimit: 3 },
      notifyTelegram: true,
      notificationTransport: mockTelegram,
      checkDeadlines: false,
      lockFilePath: lockPath,
      aiProviderId: 'mock', // Fast deterministic AI provider so test verifies full orchestration deterministically
    });

    if (pipelineReport.automationRunId && pipelineReport.automationRunId !== 'skipped_overlap') {
      createdRunIds.push(pipelineReport.automationRunId);
    }

    // Track newly created jobs, apps, and notifications for cleanup
    for (const jId of pipelineReport.discovery.savedJobIds) {
      createdJobIds.push(jId);
    }
    for (const aId of pipelineReport.preparation.preparedApplicationIds) {
      createdAppIds.push(aId);
    }

    const notifRows = await prisma.notificationLog.findMany({
      where: { metadata: { contains: pipelineReport.automationRunId } },
      select: { id: true },
    });
    for (const n of notifRows) createdNotificationIds.push(n.id);

    if (pipelineReport.status !== 'COMPLETED') {
      throw new Error(`Expected pipeline status COMPLETED, got ${pipelineReport.status}. Errors: ${pipelineReport.errors.join('; ')}`);
    }

    if (pipelineReport.discovery.rawFetched !== 6 || pipelineReport.discovery.duplicatesRemoved < 1) {
      throw new Error(`Unexpected discovery stats: fetched=${pipelineReport.discovery.rawFetched}, dupes=${pipelineReport.discovery.duplicatesRemoved}`);
    }

    if (pipelineReport.selection.selectedCount > 3 || pipelineReport.selection.selectedCount === 0) {
      throw new Error(`Expected 1..3 selected jobs, got ${pipelineReport.selection.selectedCount}`);
    }

    if (pipelineReport.preparation.applicationsPrepared !== pipelineReport.selection.selectedCount) {
      throw new Error(`Prepared count (${pipelineReport.preparation.applicationsPrepared}) mismatch with selected count (${pipelineReport.selection.selectedCount})`);
    }

    // Verify ineligible US-only job was NOT selected/prepared
    const usOnlyJob = await prisma.job.findUnique({
      where: { url: `https://jobs.example.com/auto-${batchTag}-usonly` },
      include: { applications: true, evaluations: true },
    });
    if (usOnlyJob?.evaluations[0]?.eligibility !== 'INELIGIBLE') {
      throw new Error(`Expected US-only job to be INELIGIBLE, got ${usOnlyJob?.evaluations[0]?.eligibility}`);
    }
    if ((usOnlyJob?.applications.length || 0) > 0) {
      throw new Error('SECURITY VIOLATION: Ineligible US-only job received an Application record!');
    }

    // Verify all prepared apps are in PENDING_REVIEW and have all 3 generated docs
    for (const appId of pipelineReport.preparation.preparedApplicationIds) {
      const app = await prisma.application.findUnique({
        where: { id: appId },
        include: { generatedDocuments: true },
      });
      if (!app || app.status !== 'PENDING_REVIEW') {
        throw new Error(`Expected prepared app ${appId} to be PENDING_REVIEW, got ${app?.status}`);
      }
      const docTypes = new Set(app.generatedDocuments.map((d) => d.documentType));
      if (!docTypes.has('TAILORED_RESUME') || !docTypes.has('COVER_LETTER') || !docTypes.has('APPLICATION_ANSWERS')) {
        throw new Error(`Prepared app ${appId} missing one or more generated documents.`);
      }
    }

    // Verify pre-existing PENDING_REVIEW app stayed completely untouched
    const checkedPreExisting = await prisma.application.findUnique({
      where: { id: preExistingApp.id },
    });
    if (!checkedPreExisting || checkedPreExisting.status !== 'PENDING_REVIEW' || checkedPreExisting.notes !== preExistingNote) {
      throw new Error('Pre-existing PENDING_REVIEW application was modified or overwritten!');
    }

    // Verify Telegram messages included Run ID
    if (!pipelineReport.notifications.summarySent || !pipelineReport.notifications.reviewAlertSent) {
      throw new Error('Expected summary and awaiting-review Telegram notifications to be sent.');
    }
    if (!sentMessages.some((m) => m.includes(pipelineReport.automationRunId))) {
      throw new Error('Telegram notification missing AutomationRun ID.');
    }

    // Verify AutomationRun DB stats recorded
    const dbMasterRun = await prisma.automationRun.findUnique({
      where: { id: pipelineReport.automationRunId },
    });
    if (!dbMasterRun || dbMasterRun.status !== 'COMPLETED' || !dbMasterRun.completionTime) {
      throw new Error('Master AutomationRun completion statistics not persisted properly.');
    }

    console.log(`  ✓ Master Run ID: ${pipelineReport.automationRunId} (${pipelineReport.status})`);
    console.log(`  ✓ Discovery: ${pipelineReport.discovery.rawFetched} raw -> ${pipelineReport.discovery.newJobsSaved} saved (${pipelineReport.discovery.duplicatesRemoved} duplicates skipped)`);
    console.log(`  ✓ Evaluation: ${pipelineReport.evaluation.evaluatedCount} evaluated (ineligible US-only blocked)`);
    console.log(`  ✓ Selection & Prep: ${pipelineReport.selection.selectedCount} selected (<= 3), ${pipelineReport.preparation.applicationsPrepared} prepared & moved to PENDING_REVIEW`);
    console.log('  ✓ Previous PENDING_REVIEW application remained completely untouched');
    console.log('  ✓ Telegram summary & awaiting-review alerts sent with Run ID');

    // -----------------------------------------------------------------
    // TEST 3: Prevent Overlapping Runs (Concurrency Guard)
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Testing Overlap Prevention Guard...');

    const heldLock = await acquireAutomationLock({
      trigger: 'CLI',
      lockFilePath: lockPath,
    });
    if (!heldLock.acquired) {
      throw new Error('Failed to acquire simulated lock for overlap test.');
    }

    try {
      const overlapReport = await runAutomationPipeline({
        trigger: 'SCHEDULED_CRON',
        adapters: [createSamplePipelineAdapter(`${batchTag}-overlap`)],
        lockFilePath: lockPath,
        notifyTelegram: false,
      });

      if (overlapReport.status !== 'SKIPPED_OVERLAP') {
        throw new Error(`Expected SKIPPED_OVERLAP when lock held, got ${overlapReport.status}`);
      }
      console.log(`  ✓ Concurrent run cleanly prevented (${overlapReport.status}: ${overlapReport.overlapReason})`);
    } finally {
      releaseAutomationLock(lockPath);
    }

    // -----------------------------------------------------------------
    // TEST 4: Crash Recovery (Stale Run + Dead Lock + Resuming Interrupted PREPARING App)
    // -----------------------------------------------------------------
    console.log('\n[TEST 4] Testing Crash Recovery & Resuming Interrupted PREPARING Application...');

    // Create stale interrupted AutomationRun from 2 hours ago
    const staleRun = await prisma.automationRun.create({
      data: {
        runType: 'FULL_PIPELINE',
        status: 'RUNNING',
        trigger: 'SCHEDULED_CRON',
        startTime: new Date(Date.now() - 2 * 60 * 60 * 1000),
      },
    });
    createdRunIds.push(staleRun.id);

    // Write orphaned lockfile with dead PID
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 99999999,
        startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        trigger: 'SCHEDULED_CRON',
        runId: staleRun.id,
      })
    );

    // Create an application stuck in PREPARING from the interrupted run
    const interruptedJob = await prisma.job.create({
      data: {
        title: 'Interrupted Preparation AI Role',
        company: `Recovery Corp ${batchTag}`,
        description: 'Remote worldwide AI engineering position open to Nigeria.',
        url: `https://jobs.example.com/recovery-${batchTag}`,
        location: 'Remote (Worldwide)',
        workArrangement: 'remote',
      },
    });
    createdJobIds.push(interruptedJob.id);

    const interruptedApp = await prisma.application.create({
      data: {
        jobId: interruptedJob.id,
        status: 'PREPARING',
        preparationDate: new Date(Date.now() - 3600 * 1000),
      },
    });
    createdAppIds.push(interruptedApp.id);

    // Run pipeline skipping discovery so it recovers stale run + finishes interrupted PREPARING app
    const recoveryReport = await runAutomationPipeline({
      trigger: 'CLI',
      skipDiscovery: true,
      evaluationDelayMs: 0,
      generationDelayMs: 0,
      selectionConfig: { maxSelectionLimit: 3 },
      notifyTelegram: false,
      lockFilePath: lockPath,
      aiProviderId: 'mock',
    });
    if (recoveryReport.automationRunId && recoveryReport.automationRunId !== 'skipped_overlap') {
      createdRunIds.push(recoveryReport.automationRunId);
    }

    const updatedStaleRun = await prisma.automationRun.findUnique({ where: { id: staleRun.id } });
    if (!updatedStaleRun || updatedStaleRun.status !== 'FAILED') {
      throw new Error(`Expected stale run to be recovered as FAILED, got ${updatedStaleRun?.status}`);
    }

    const recoveredApp = await prisma.application.findUnique({
      where: { id: interruptedApp.id },
      include: { generatedDocuments: true },
    });
    if (!recoveredApp || recoveredApp.status !== 'PENDING_REVIEW') {
      throw new Error(`Expected interrupted PREPARING app to complete to PENDING_REVIEW, got ${recoveredApp?.status}`);
    }

    console.log(`  ✓ Recovered ${recoveryReport.staleRunsRecovered} stale interrupted run(s) & cleaned orphaned lockfile.`);
    console.log('  ✓ Resumed interrupted PREPARING application cleanly to PENDING_REVIEW with all materials.');

    // -----------------------------------------------------------------
    // TEST 5: Discovery Failure Handling & Failure Telegram Alert
    // -----------------------------------------------------------------
    console.log('\n[TEST 5] Testing Source Failure Handling & Failure Telegram Notification...');

    const { transport: failMockTelegram, sentMessages: failMessages } = createMockTelegramTransport();
    const failReport = await runAutomationPipeline({
      trigger: 'SCHEDULED_CRON',
      adapters: [createFailingAdapter(batchTag)],
      maxEvaluationsPerRun: 0,
      selectionConfig: { maxSelectionLimit: 0 },
      notifyTelegram: true,
      notificationTransport: failMockTelegram,
      checkDeadlines: false,
      lockFilePath: lockPath,
      aiProviderId: 'mock',
    });
    if (failReport.automationRunId && failReport.automationRunId !== 'skipped_overlap') {
      createdRunIds.push(failReport.automationRunId);
    }

    const failNotifs = await prisma.notificationLog.findMany({
      where: { metadata: { contains: failReport.automationRunId } },
      select: { id: true },
    });
    for (const n of failNotifs) createdNotificationIds.push(n.id);

    if (failReport.status !== 'FAILED' || !failReport.notifications.failureAlertSent) {
      throw new Error(`Expected FAILED status with failureAlertSent=true, got status=${failReport.status}, alert=${failReport.notifications.failureAlertSent}`);
    }
    if (!failMessages.some((m) => m.includes('JOBPILOT AI — RUN FAILED') && m.includes(failReport.automationRunId))) {
      throw new Error('Failure Telegram alert missing title or Run ID.');
    }
    if (fs.existsSync(lockPath)) {
      throw new Error('Lockfile was not released after failed run!');
    }

    console.log(`  ✓ Failed discovery captured cleanly (${failReport.status}), Telegram failure alert dispatched, lock released.`);

    console.log('\n================================================================');
    console.log(' ALL PHASE 8 AUTOMATION RUNNER TESTS PASSED (5/5)               ');
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ PHASE 8 AUTOMATION TEST FAILED:', err);
    throw err;
  } finally {
    console.log('Cleaning up Phase 8 test data...');
    try {
      for (const lp of tempLockFiles) {
        releaseAutomationLock(lp);
      }
      for (const appId of createdAppIds) {
        const dir = path.join(process.cwd(), 'storage', 'generated_documents', appId);
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
        await prisma.generatedDocument.deleteMany({ where: { applicationId: appId } });
        await prisma.activityLog.deleteMany({
          where: { OR: [{ entityId: appId }, { details: { contains: appId } }] },
        });
        await prisma.application.delete({ where: { id: appId } }).catch(() => {});
      }
      if (createdJobIds.length > 0) {
        await prisma.jobEvaluation.deleteMany({ where: { jobId: { in: createdJobIds } } });
        await prisma.activityLog.deleteMany({ where: { entityType: 'Job', entityId: { in: createdJobIds } } });
        await prisma.job.deleteMany({ where: { id: { in: createdJobIds } } });
      }
      if (createdNotificationIds.length > 0) {
        await prisma.activityLog.deleteMany({
          where: { entityType: 'NotificationLog', entityId: { in: createdNotificationIds } },
        });
        await prisma.notificationLog.deleteMany({ where: { id: { in: createdNotificationIds } } });
      }
      if (createdRunIds.length > 0) {
        await prisma.activityLog.deleteMany({ where: { automationRunId: { in: createdRunIds } } });
        await prisma.activityLog.deleteMany({
          where: { entityType: 'AutomationRun', entityId: { in: createdRunIds } },
        });
        await prisma.automationRun.deleteMany({ where: { id: { in: createdRunIds } } });
      }
      await prisma.jobSource
        .deleteMany({ where: { name: { contains: batchTag } } })
        .catch(() => {});
      console.log('Cleanup completed successfully.');
    } catch (cleanupErr) {
      console.error('Error during Phase 8 cleanup:', cleanupErr);
    }
  }
}

runPhase8Tests().catch((err) => {
  console.error(err);
  process.exit(1);
});
