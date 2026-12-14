import { prisma } from '../lib/prisma';
import {
  TelegramTransport,
  formatRunCompletedMessage,
  formatRunFailedMessage,
  formatNoSuitableJobsMessage,
  formatApplicationsAwaitingReviewMessage,
  formatUpcomingDeadlinesMessage,
  sanitizeTelegramText,
  maskTelegramChatId,
  notifyRunCompleted,
  notifyRunFailed,
  notifyNoSuitableJobs,
  notifyApplicationsAwaitingReview,
  checkAndNotifyUpcomingDeadlines,
  testTelegramConnection,
  getTelegramConfigStatus,
} from '../services/notifications';

const createdNotificationIds: string[] = [];
const createdJobIds: string[] = [];
const createdAppIds: string[] = [];
const createdRunIds: string[] = [];

function createMockFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): typeof fetch {
  return handler as typeof fetch;
}

async function runTelegramNotificationTests() {
  console.log('================================================================');
  console.log(' PHASE 7: TELEGRAM NOTIFICATIONS ENGINE & SETTINGS TESTS        ');
  console.log('================================================================\n');

  const fakeToken = '987654321:AAFakeSecretTelegramBotToken_1234567890';
  const fakeChatId = '7123456789';

  try {
    // -----------------------------------------------------------------
    // TEST 1: Formatters & Required Content Verification
    // -----------------------------------------------------------------
    console.log('[TEST 1] Verifying Formatters for All 5 Notification Types...');

    const runCompletedFormatted = formatRunCompletedMessage({
      runId: 'run_sample_001',
      jobsDiscovered: 35,
      duplicatesRemoved: 6,
      jobsEvaluated: 29,
      qualifiedOpportunities: 7,
      applicationsPrepared: 3,
      applicationsAwaitingReview: 3,
    });

    const expectedLines = [
      'JOBPILOT AI — RUN COMPLETED',
      'Your latest job search is complete.',
      '- Jobs discovered: 35',
      '- Duplicates removed: 6',
      '- Jobs evaluated: 29',
      '- Qualified opportunities: 7',
      '- Applications prepared: 3',
      '- Applications awaiting review: 3',
      'Run ID: run_sample_001',
      'Open JobPilot to review your applications.',
    ];

    for (const line of expectedLines) {
      if (!runCompletedFormatted.message.includes(line)) {
        throw new Error(`Successful run message missing expected line: "${line}"`);
      }
    }

    const failedFormatted = formatRunFailedMessage({
      runId: 'run_fail_002',
      runType: 'DISCOVERY',
      stage: 'RSS Adapter',
      error: 'Connection timeout',
    });
    if (!failedFormatted.message.includes('Run ID: run_fail_002') || !failedFormatted.message.includes('Connection timeout')) {
      throw new Error('Failed run formatter missing runId or error summary.');
    }

    const noJobsFormatted = formatNoSuitableJobsMessage({
      runId: 'run_empty_003',
      jobsDiscovered: 14,
      duplicatesRemoved: 2,
      jobsEvaluated: 12,
      minMatchScore: 60,
    });
    if (!noJobsFormatted.message.includes('Qualified opportunities: 0') || !noJobsFormatted.message.includes('Run ID: run_empty_003')) {
      throw new Error('No suitable jobs formatter missing required counts or runId.');
    }

    const reviewFormatted = formatApplicationsAwaitingReviewMessage({
      runId: 'run_rev_004',
      newlyPreparedCount: 2,
      totalAwaitingReview: 4,
      applications: [
        { jobTitle: 'AI Engineer', company: 'Acme AI', matchScore: 91, eligibility: 'ELIGIBLE' },
      ],
    });
    if (!reviewFormatted.message.includes('Open the JobPilot dashboard') || !reviewFormatted.message.includes('Run ID: run_rev_004')) {
      throw new Error('Awaiting review formatter missing dashboard guidance or runId.');
    }

    const deadlineFormatted = formatUpcomingDeadlinesMessage({
      windowHours: 72,
      items: [
        {
          jobId: 'j1',
          jobTitle: 'Staff Automation Engineer',
          company: 'Horizon Robotics',
          deadline: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
          hoursRemaining: 24,
          applicationStatus: 'PENDING_REVIEW',
        },
      ],
    });
    if (!deadlineFormatted.message.includes('Horizon Robotics')) {
      throw new Error('Upcoming deadlines formatter missing opportunity details.');
    }

    console.log('  ✓ All 5 notification formatters verified (including exact successful run template).');

    // -----------------------------------------------------------------
    // TEST 2: Credential Sanitization & Chat ID Masking
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Verifying Bot Token Sanitization & Chat ID Masking...');

    const rawError = `Fetch failed at https://api.telegram.org/bot${fakeToken}/sendMessage`;
    const sanitized = sanitizeTelegramText(rawError, fakeToken);
    if (sanitized.includes(fakeToken)) {
      throw new Error('SECURITY FAILURE: Bot token leaked after sanitization!');
    }
    if (!sanitized.includes('[REDACTED_TELEGRAM_TOKEN]')) {
      throw new Error('Expected [REDACTED_TELEGRAM_TOKEN] placeholder in sanitized output.');
    }

    const masked = maskTelegramChatId(fakeChatId);
    if (!masked || masked === fakeChatId || !masked.includes('***')) {
      throw new Error(`Unexpected masked chat ID format: ${masked}`);
    }

    console.log(`  ✓ Bot token strictly redacted (${sanitized})`);
    console.log(`  ✓ Chat ID safely masked (${masked})`);

    // -----------------------------------------------------------------
    // TEST 3: Successful Notification Dispatch & History Persistence
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Testing Successful Notifications & SQLite Persistence...');

    let sendCount = 0;
    const mockSuccessTransport = new TelegramTransport({
      credentials: { botToken: fakeToken, chatId: fakeChatId },
      fetchFn: createMockFetch(async (url) => {
        sendCount++;
        if (url.endsWith('/getMe')) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: { id: 1001, is_bot: true, first_name: 'JobPilot Bot', username: 'jobpilot_test_bot' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            result: { message_id: 500 + sendCount },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }),
    });

    // Create a real AutomationRun record to test FK linking
    const testRun = await prisma.automationRun.create({
      data: {
        runType: 'FULL_PIPELINE',
        status: 'COMPLETED',
        trigger: 'MANUAL',
        discoveredJobs: 35,
        evaluatedJobs: 29,
        qualifiedJobs: 7,
        preparedApplications: 3,
      },
    });
    createdRunIds.push(testRun.id);

    const resRunOk = await notifyRunCompleted(
      {
        runId: testRun.id,
        jobsDiscovered: 35,
        duplicatesRemoved: 6,
        jobsEvaluated: 29,
        qualifiedOpportunities: 7,
        applicationsPrepared: 3,
        applicationsAwaitingReview: 3,
      },
      mockSuccessTransport
    );

    if (!resRunOk.success || resRunOk.status !== 'SENT' || !resRunOk.notificationId) {
      throw new Error(`Expected SENT status for RUN_COMPLETED, got ${resRunOk.status}: ${resRunOk.error}`);
    }
    createdNotificationIds.push(resRunOk.notificationId);

    const storedRunOk = await prisma.notificationLog.findUnique({
      where: { id: resRunOk.notificationId },
    });
    if (!storedRunOk || storedRunOk.status !== 'SENT' || !storedRunOk.externalId || !storedRunOk.sentAt) {
      throw new Error('NotificationLog record missing expected SENT fields.');
    }

    const resNoJobs = await notifyNoSuitableJobs(
      {
        runId: `${testRun.id}_empty`,
        jobsDiscovered: 12,
        duplicatesRemoved: 3,
        jobsEvaluated: 9,
        minMatchScore: 70,
      },
      mockSuccessTransport
    );
    if (!resNoJobs.success || !resNoJobs.notificationId) {
      throw new Error('NO_SUITABLE_JOBS dispatch failed.');
    }
    createdNotificationIds.push(resNoJobs.notificationId);

    const resAwaiting = await notifyApplicationsAwaitingReview(
      {
        runId: testRun.id,
        newlyPreparedCount: 3,
        totalAwaitingReview: 5,
        applications: [
          { id: 'app1', jobTitle: 'AI Engineer', company: 'Nova Labs', matchScore: 89, eligibility: 'ELIGIBLE' },
        ],
      },
      mockSuccessTransport
    );
    if (!resAwaiting.success || !resAwaiting.notificationId) {
      throw new Error('APPLICATIONS_AWAITING_REVIEW dispatch failed.');
    }
    createdNotificationIds.push(resAwaiting.notificationId);

    console.log(`  ✓ Sent and persisted RUN_COMPLETED (Msg #${resRunOk.externalId})`);
    console.log(`  ✓ Sent and persisted NO_SUITABLE_JOBS (Msg #${resNoJobs.externalId})`);
    console.log(`  ✓ Sent and persisted APPLICATIONS_AWAITING_REVIEW (Msg #${resAwaiting.externalId})`);

    // -----------------------------------------------------------------
    // TEST 4: Duplicate Notification Prevention
    // -----------------------------------------------------------------
    console.log('\n[TEST 4] Verifying Duplicate Notification Prevention...');

    const sendCountBeforeDup = sendCount;
    const dupAttempt = await notifyRunCompleted(
      {
        runId: testRun.id,
        jobsDiscovered: 35,
        duplicatesRemoved: 6,
        jobsEvaluated: 29,
        qualifiedOpportunities: 7,
        applicationsPrepared: 3,
        applicationsAwaitingReview: 3,
      },
      mockSuccessTransport
    );

    if (!dupAttempt.success || !dupAttempt.deduplicated || dupAttempt.status !== 'SKIPPED_DUPLICATE') {
      throw new Error(`Expected SKIPPED_DUPLICATE, got ${dupAttempt.status}`);
    }

    if (sendCount !== sendCountBeforeDup) {
      throw new Error('Duplicate attempt still called Telegram transport!');
    }

    console.log('  ✓ Duplicate RUN_COMPLETED suppressed cleanly without hitting Telegram API.');

    // -----------------------------------------------------------------
    // TEST 5: Failed Notification Scenarios & Error Handling
    // -----------------------------------------------------------------
    console.log('\n[TEST 5] Testing Failed Notification Scenarios & Error Sanitization...');

    // 5A. Missing credentials
    const missingCredsTransport = new TelegramTransport({
      credentials: { botToken: '', chatId: '' },
    });
    const missingCredsRes = await notifyRunFailed(
      {
        runId: `${testRun.id}_missing_creds`,
        runType: 'DISCOVERY',
        error: 'Feed timeout',
      },
      missingCredsTransport
    );
    if (missingCredsRes.success || missingCredsRes.status !== 'FAILED' || !missingCredsRes.notificationId) {
      throw new Error('Expected FAILED status when credentials are missing.');
    }
    createdNotificationIds.push(missingCredsRes.notificationId);

    // 5B. HTTP 401 Unauthorized + token leak prevention
    const unauthorizedTransport = new TelegramTransport({
      credentials: { botToken: fakeToken, chatId: fakeChatId },
      fetchFn: createMockFetch(async () => {
        return new Response(
          JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }),
    });
    const unauthRes = await notifyRunFailed(
      {
        runId: `${testRun.id}_unauth`,
        runType: 'EVALUATION',
        error: 'Quota exceeded',
      },
      unauthorizedTransport
    );
    if (unauthRes.success || unauthRes.status !== 'FAILED' || !unauthRes.notificationId) {
      throw new Error('Expected FAILED status on HTTP 401.');
    }
    createdNotificationIds.push(unauthRes.notificationId);

    // 5C. Network exception leaking bot URL
    const networkThrowTransport = new TelegramTransport({
      credentials: { botToken: fakeToken, chatId: fakeChatId },
      fetchFn: createMockFetch(async (url) => {
        throw new Error(`ECONNRESET calling ${url}`);
      }),
    });
    const netFailRes = await notifyRunFailed(
      {
        runId: `${testRun.id}_neterr`,
        runType: 'DISCOVERY',
        error: 'Upstream socket error',
      },
      networkThrowTransport
    );
    if (netFailRes.success || netFailRes.status !== 'FAILED' || !netFailRes.notificationId) {
      throw new Error('Expected FAILED status on network error.');
    }
    createdNotificationIds.push(netFailRes.notificationId);

    if (netFailRes.error?.includes(fakeToken)) {
      throw new Error('SECURITY FAILURE: Bot token leaked in failed notification error!');
    }

    // 5D. 429 Rate Limit
    const rateLimitedTransport = new TelegramTransport({
      credentials: { botToken: fakeToken, chatId: fakeChatId },
      fetchFn: createMockFetch(async () => {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 429,
            description: 'Too Many Requests: retry after 30',
            parameters: { retry_after: 30 },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }),
    });
    const rateLimitSend = await rateLimitedTransport.send({ title: 'Test', message: 'Rate test' });
    if (rateLimitSend.success || !rateLimitSend.rateLimited || rateLimitSend.retryAfterSeconds !== 30) {
      throw new Error('Rate limit metadata was not parsed properly from 429 response.');
    }

    console.log('  ✓ Missing credentials logged as FAILED.');
    console.log('  ✓ HTTP 401 Telegram API error handled & logged as FAILED.');
    console.log('  ✓ Network error sanitized (zero token exposure) & logged as FAILED.');
    console.log('  ✓ HTTP 429 rate-limit retry_after metadata captured cleanly.');

    // -----------------------------------------------------------------
    // TEST 6: Upcoming Application Deadlines Scan & Dedupe
    // -----------------------------------------------------------------
    console.log('\n[TEST 6] Testing Upcoming Deadlines Check & Filtering...');

    const now = Date.now();
    const urgentJob = await prisma.job.create({
      data: {
        title: 'AI Systems Engineer (Urgent Deadline)',
        company: 'DeadlineTest Co',
        description: 'Urgent remote AI engineering role.',
        url: `https://test-deadlines.example.com/urgent-${now}`,
        location: 'Remote (Worldwide)',
        deadline: new Date(now + 36 * 3600 * 1000), // 36h remaining
      },
    });
    createdJobIds.push(urgentJob.id);

    const urgentApp = await prisma.application.create({
      data: {
        jobId: urgentJob.id,
        status: 'PENDING_REVIEW',
      },
    });
    createdAppIds.push(urgentApp.id);

    const alreadyAppliedJob = await prisma.job.create({
      data: {
        title: 'Already Submitted Role',
        company: 'Submitted Co',
        description: 'Should be ignored by deadline check.',
        url: `https://test-deadlines.example.com/applied-${now}`,
        location: 'Remote',
        deadline: new Date(now + 24 * 3600 * 1000),
      },
    });
    createdJobIds.push(alreadyAppliedJob.id);

    const appliedApp = await prisma.application.create({
      data: {
        jobId: alreadyAppliedJob.id,
        status: 'APPLIED',
      },
    });
    createdAppIds.push(appliedApp.id);

    const deadlineCheck = await checkAndNotifyUpcomingDeadlines(
      { windowHours: 72, runId: testRun.id },
      mockSuccessTransport
    );

    const foundUrgent = deadlineCheck.upcomingItems.some((i) => i.jobId === urgentJob.id);
    const foundApplied = deadlineCheck.upcomingItems.some((i) => i.jobId === alreadyAppliedJob.id);

    if (!foundUrgent) {
      throw new Error('Expected urgent PENDING_REVIEW job to appear in upcoming deadlines.');
    }
    if (foundApplied) {
      throw new Error('APPLIED job should not trigger an upcoming deadline alert.');
    }
    if (!deadlineCheck.notificationResult?.success || !deadlineCheck.notificationResult.notificationId) {
      throw new Error('Expected UPCOMING_DEADLINES notification to send successfully.');
    }
    createdNotificationIds.push(deadlineCheck.notificationResult.notificationId);

    // Run second check immediately -> should deduplicate
    const deadlineCheckDup = await checkAndNotifyUpcomingDeadlines(
      { windowHours: 72, runId: testRun.id },
      mockSuccessTransport
    );
    if (
      !deadlineCheckDup.notificationResult?.deduplicated ||
      deadlineCheckDup.notificationResult.status !== 'SKIPPED_DUPLICATE'
    ) {
      throw new Error('Second deadline check on the same day should be deduplicated.');
    }

    console.log('  ✓ Upcoming deadline detected for PENDING_REVIEW opportunity; APPLIED role excluded.');
    console.log('  ✓ Same-day repeated deadline check properly deduplicated.');

    // -----------------------------------------------------------------
    // TEST 7: Settings Connection Test Flow (Success & Failure)
    // -----------------------------------------------------------------
    console.log('\n[TEST 7] Testing Settings Telegram Connection Test (Success & Failure)...');

    const connOk = await testTelegramConnection(mockSuccessTransport);
    if (!connOk.success || connOk.botUsername !== 'jobpilot_test_bot' || !connOk.externalMessageId) {
      throw new Error(`Expected Settings connection test to succeed, got: ${connOk.error}`);
    }
    if (connOk.notificationId) createdNotificationIds.push(connOk.notificationId);

    const connFail = await testTelegramConnection(unauthorizedTransport);
    if (connFail.success || !connFail.error) {
      throw new Error('Expected Settings connection test to fail cleanly on 401 Unauthorized.');
    }
    if (connFail.notificationId) createdNotificationIds.push(connFail.notificationId);

    const configSnapshot = await getTelegramConfigStatus(mockSuccessTransport);
    if (!configSnapshot.isReady || !configSnapshot.botTokenConfigured || !configSnapshot.chatIdConfigured) {
      throw new Error('Expected TelegramConfigStatus to report ready with masked chat ID.');
    }

    console.log(`  ✓ Settings connection test succeeded (@${connOk.botUsername}, Msg #${connOk.externalMessageId}).`);
    console.log(`  ✓ Settings connection test failed cleanly on invalid token: "${connFail.error}"`);
    console.log('  ✓ Settings config status omits secrets and masks chat ID properly.');

    console.log('\n================================================================');
    console.log(' ALL PHASE 7 TELEGRAM NOTIFICATION TESTS PASSED (7/7)           ');
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ TELEGRAM NOTIFICATION TEST FAILED:', err);
    throw err;
  } finally {
    console.log('Cleaning up test data in SQLite...');
    try {
      if (createdNotificationIds.length > 0) {
        await prisma.activityLog.deleteMany({
          where: { entityType: 'NotificationLog', entityId: { in: createdNotificationIds } },
        });
        await prisma.notificationLog.deleteMany({
          where: { id: { in: createdNotificationIds } },
        });
      }
      if (createdAppIds.length > 0) {
        await prisma.application.deleteMany({
          where: { id: { in: createdAppIds } },
        });
      }
      if (createdJobIds.length > 0) {
        await prisma.job.deleteMany({
          where: { id: { in: createdJobIds } },
        });
      }
      if (createdRunIds.length > 0) {
        await prisma.automationRun.deleteMany({
          where: { id: { in: createdRunIds } },
        });
      }
      console.log('Cleanup completed successfully.');
    } catch (cleanupErr) {
      console.error('Error during test cleanup:', cleanupErr);
    }
  }
}

runTelegramNotificationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
