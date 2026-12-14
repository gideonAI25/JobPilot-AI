import { prisma } from '../lib/prisma';
import {
  getAutomationDashboardData,
  getAutomationRunDetail,
  setAutomationEnabled,
  getOrCreateAutomationSettings,
  readSchedulerLogFile,
  runAutomationPipeline,
} from '../services/automation';

const createdRunIds: string[] = [];

async function runAutomationDashboardTests() {
  console.log('================================================================');
  console.log(' PHASE 8: AUTOMATION TELEMETRY, HISTORY & CONTROLS TESTS        ');
  console.log('================================================================\n');

  const initialSettings = await getOrCreateAutomationSettings();
  const originalEnabledState = initialSettings.isEnabled;

  try {
    // -----------------------------------------------------------------
    // TEST 1: Real Database Aggregation & Run History Inspection
    // -----------------------------------------------------------------
    console.log('[TEST 1] Verifying Real Database Metrics & Run History...');

    const testSuccessRun = await prisma.automationRun.create({
      data: {
        runType: 'FULL_PIPELINE',
        status: 'COMPLETED',
        trigger: 'MANUAL',
        startTime: new Date(Date.now() - 60000),
        completionTime: new Date(Date.now() - 30000),
        discoveredJobs: 20,
        duplicatesRemoved: 4,
        evaluatedJobs: 16,
        qualifiedJobs: 5,
        preparedApplications: 2,
      },
    });
    createdRunIds.push(testSuccessRun.id);

    const testFailRun = await prisma.automationRun.create({
      data: {
        runType: 'DISCOVERY',
        status: 'FAILED',
        trigger: 'SCHEDULED_CRON',
        startTime: new Date(Date.now() - 120000),
        completionTime: new Date(Date.now() - 110000),
        discoveredJobs: 0,
        duplicatesRemoved: 0,
        evaluatedJobs: 0,
        qualifiedJobs: 0,
        preparedApplications: 0,
        errors: JSON.stringify(['Simulated network failure in test']),
      },
    });
    createdRunIds.push(testFailRun.id);

    await prisma.activityLog.create({
      data: {
        automationRunId: testSuccessRun.id,
        level: 'INFO',
        action: 'AUTOMATION_PIPELINE_COMPLETED',
        entityType: 'AutomationRun',
        entityId: testSuccessRun.id,
        details: JSON.stringify({ duplicatesRemoved: 4 }),
      },
    });

    const dash = await getAutomationDashboardData(50);

    if (dash.metrics.totalRuns < 2 || dash.metrics.successfulRuns < 1 || dash.metrics.failedRuns < 1) {
      throw new Error(`Unexpected aggregate counts: ${JSON.stringify(dash.metrics)}`);
    }

    const foundSuccess = dash.runs.find((r) => r.id === testSuccessRun.id);
    const foundFail = dash.runs.find((r) => r.id === testFailRun.id);
    if (!foundSuccess || foundSuccess.duplicatesRemoved !== 4 || foundSuccess.preparedApplications !== 2) {
      throw new Error('Test success run missing expected metrics in dashboard run history.');
    }
    if (!foundFail || foundFail.errors.length !== 1) {
      throw new Error('Test failed run missing expected error array.');
    }

    console.log(`  ✓ Total runs: ${dash.metrics.totalRuns} (Success: ${dash.metrics.successfulRuns}, Failed: ${dash.metrics.failedRuns})`);
    console.log(`  ✓ Totals — Discovered: ${dash.metrics.jobsDiscovered}, Dupes: ${dash.metrics.duplicatesRemoved}, Evaluated: ${dash.metrics.jobsEvaluated}, Prepared: ${dash.metrics.applicationsPrepared}`);
    console.log(`  ✓ Last successful run & last failed run populated from SQLite.`);

    // -----------------------------------------------------------------
    // TEST 2: Individual Run Detail Inspection
    // -----------------------------------------------------------------
    console.log('\n[TEST 2] Testing Individual Run Detail Inspection...');

    const detail = await getAutomationRunDetail(testSuccessRun.id);
    if (!detail || detail.run.id !== testSuccessRun.id || detail.activityLogs.length === 0) {
      throw new Error('Run detail inspection failed to load run or activity logs.');
    }
    console.log(`  ✓ Run detail loaded (${detail.activityLogs.length} linked activity log event(s)).`);

    // -----------------------------------------------------------------
    // TEST 3: Enable / Disable Scheduled Automation & Enforcement
    // -----------------------------------------------------------------
    console.log('\n[TEST 3] Testing Enable/Disable Toggle & Scheduled Skip Enforcement...');

    const disableRes = await setAutomationEnabled(false, 'AUTOMATED_TEST');
    if (!disableRes.success || disableRes.isEnabled !== false) {
      throw new Error('Failed to disable automation.');
    }

    const disabledDash = await getAutomationDashboardData(10);
    if (disabledDash.settings.isEnabled !== false || disabledDash.settings.nextScheduledRun !== null) {
      throw new Error('Dashboard did not reflect disabled automation state.');
    }

    const skippedReport = await runAutomationPipeline({
      trigger: 'SCHEDULED_CRON',
      notifyTelegram: false,
    });
    if (skippedReport.status !== 'SKIPPED_DISABLED') {
      throw new Error(`Expected SKIPPED_DISABLED when disabled, got ${skippedReport.status}`);
    }

    const enableRes = await setAutomationEnabled(true, 'AUTOMATED_TEST');
    if (!enableRes.success || enableRes.isEnabled !== true) {
      throw new Error('Failed to re-enable automation.');
    }

    console.log(`  ✓ Disabled automation cleanly (${disableRes.syncMessage})`);
    console.log('  ✓ Scheduled execution skipped cleanly while disabled (SKIPPED_DISABLED).');
    console.log(`  ✓ Re-enabled automation cleanly (${enableRes.syncMessage})`);

    // -----------------------------------------------------------------
    // TEST 4: Safe Scheduler Log Reader & Path Traversal Protection
    // -----------------------------------------------------------------
    console.log('\n[TEST 4] Testing Scheduler Log Reader & Traversal Guard...');

    const logRead = readSchedulerLogFile('latest.log');
    if (logRead.files.length > 0 && !logRead.content) {
      throw new Error('Expected latest.log content to be readable.');
    }

    const traversalRead = readSchedulerLogFile('../../.env');
    if (traversalRead.content !== null) {
      throw new Error('SECURITY VIOLATION: Path traversal attempt returned file content!');
    }

    console.log(`  ✓ Scheduler log reader safe (${logRead.files.length} file(s) listed, traversal blocked).`);

    console.log('\n================================================================');
    console.log(' ALL AUTOMATION DASHBOARD & CONTROL TESTS PASSED (4/4)          ');
    console.log('================================================================\n');
  } catch (err) {
    console.error('\n❌ AUTOMATION DASHBOARD TEST FAILED:', err);
    throw err;
  } finally {
    console.log('Cleaning up test data...');
    await setAutomationEnabled(originalEnabledState, 'TEST_RESTORE').catch(() => {});
    if (createdRunIds.length > 0) {
      await prisma.activityLog.deleteMany({
        where: {
          OR: [
            { automationRunId: { in: createdRunIds } },
            { entityId: { in: createdRunIds } },
          ],
        },
      });
      await prisma.automationRun.deleteMany({
        where: { id: { in: createdRunIds } },
      });
    }
    await prisma.activityLog
      .deleteMany({
        where: {
          action: {
            in: [
              'AUTOMATION_SCHEDULE_ENABLED',
              'AUTOMATION_SCHEDULE_DISABLED',
              'AUTOMATION_SCHEDULED_RUN_SKIPPED_DISABLED',
            ],
          },
          details: { contains: 'AUTOMATED_TEST' },
        },
      })
      .catch(() => {});
    console.log('Cleanup completed successfully.');
    await prisma.$disconnect();
  }
}

runAutomationDashboardTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
