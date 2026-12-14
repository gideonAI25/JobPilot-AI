import { prisma } from '../lib/prisma';
import {
  runAutomationPipeline,
  releaseAutomationLock,
  getScheduleInfo,
  formatDateInWAT,
  AutomationTrigger,
} from '../services/automation';

function parseCliArgs(argv: string[]) {
  let trigger: AutomationTrigger = 'CLI';
  let maxSelectionLimit = 3;
  let maxEvaluationsPerRun = 25;
  let evaluationDelayMs = 1000;
  let generationDelayMs = 800;
  let skipDiscovery = false;
  let notifyTelegram: boolean | undefined = undefined;
  let checkDeadlines = true;
  let help = false;

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--skip-discovery') {
      skipDiscovery = true;
    } else if (arg === '--no-notify') {
      notifyTelegram = false;
    } else if (arg === '--notify') {
      notifyTelegram = true;
    } else if (arg === '--no-deadlines') {
      checkDeadlines = false;
    } else if (arg.startsWith('--trigger=')) {
      const val = arg.split('=')[1]?.toUpperCase();
      if (val === 'MANUAL' || val === 'SCHEDULED_CRON' || val === 'CLI') {
        trigger = val;
      }
    } else if (arg.startsWith('--limit=')) {
      const num = parseInt(arg.split('=')[1], 10);
      if (!Number.isNaN(num) && num >= 0) maxSelectionLimit = num;
    } else if (arg.startsWith('--max-evals=')) {
      const num = parseInt(arg.split('=')[1], 10);
      if (!Number.isNaN(num) && num >= 0) maxEvaluationsPerRun = num;
    } else if (arg.startsWith('--eval-delay-ms=')) {
      const num = parseInt(arg.split('=')[1], 10);
      if (!Number.isNaN(num) && num >= 0) evaluationDelayMs = num;
    } else if (arg.startsWith('--gen-delay-ms=')) {
      const num = parseInt(arg.split('=')[1], 10);
      if (!Number.isNaN(num) && num >= 0) generationDelayMs = num;
    }
  }

  return {
    trigger,
    maxSelectionLimit,
    maxEvaluationsPerRun,
    evaluationDelayMs,
    generationDelayMs,
    skipDiscovery,
    notifyTelegram,
    checkDeadlines,
    help,
  };
}

function printHelp() {
  console.log(`
JobPilot AI — Standalone Automation Runner

Usage:
  npm run automation:run -- [options]
  npx tsx -r ./scripts/test-bootstrap.js scripts/run-automation.ts [options]

Options:
  --trigger=CLI|MANUAL|SCHEDULED_CRON   Run trigger tag (default: CLI)
  --limit=<number>                      Max opportunities to select (default: 3)
  --max-evals=<number>                  Max unevaluated jobs per run (default: 25)
  --eval-delay-ms=<ms>                  Cooldown between Gemini evaluations (default: 1000)
  --gen-delay-ms=<ms>                   Cooldown between Gemini doc generations (default: 800)
  --skip-discovery                      Skip external job feeds; process existing jobs only
  --notify / --no-notify                Force enable/disable Telegram notifications
  --no-deadlines                        Skip upcoming deadline notification check
  -h, --help                            Show this help message

Target WAT Schedule (Nigeria, UTC+1):
  9:00 AM WAT, 3:00 PM WAT, 9:00 PM WAT
`);
}

let activeRunIdForSignal: string | null = null;

async function handleInterruption(signal: string) {
  console.warn(`\n[RUNNER] Received ${signal}. Cleaning up lock and recording interruption...`);
  if (activeRunIdForSignal) {
    try {
      await prisma.automationRun.update({
        where: { id: activeRunIdForSignal },
        data: {
          status: 'FAILED',
          completionTime: new Date(),
          errors: JSON.stringify([`Run interrupted cleanly via ${signal}`]),
        },
      });
    } catch {}
  }
  releaseAutomationLock();
  await prisma.$disconnect().catch(() => {});
  process.exit(130);
}

process.on('SIGINT', () => {
  void handleInterruption('SIGINT');
});
process.on('SIGTERM', () => {
  void handleInterruption('SIGTERM');
});

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.help) {
    printHelp();
    await prisma.$disconnect();
    return;
  }

  const scheduleInfo = getScheduleInfo();
  console.log('================================================================');
  console.log(' JOBPILOT AI — STANDALONE AUTOMATION PIPELINE RUNNER            ');
  console.log('================================================================');
  console.log(`Start Time (WAT):    ${formatDateInWAT(new Date())}`);
  console.log(`Trigger:             ${opts.trigger}`);
  console.log(`Selection Cap:       ${opts.maxSelectionLimit} job(s)`);
  console.log(`Eval Cap / Pacing:   ${opts.maxEvaluationsPerRun} jobs (${opts.evaluationDelayMs}ms delay)`);
  console.log(`Schedule Policy:     ${scheduleInfo.scheduleSummary}`);
  console.log(`Next Scheduled Slot: ${scheduleInfo.nextRunWatFormatted}`);
  console.log('----------------------------------------------------------------\n');

  const report = await runAutomationPipeline({
    trigger: opts.trigger,
    skipDiscovery: opts.skipDiscovery,
    maxEvaluationsPerRun: opts.maxEvaluationsPerRun,
    evaluationDelayMs: opts.evaluationDelayMs,
    generationDelayMs: opts.generationDelayMs,
    selectionConfig: { maxSelectionLimit: opts.maxSelectionLimit },
    notifyTelegram: opts.notifyTelegram,
    checkDeadlines: opts.checkDeadlines,
    onProgress: (stage, message) => {
      console.log(`[${stage}] ${message}`);
    },
  });

  activeRunIdForSignal = report.automationRunId;

  console.log('\n================================================================');
  console.log(' AUTOMATION RUN SUMMARY                                         ');
  console.log('================================================================');
  console.log(`Run ID:                ${report.automationRunId}`);
  console.log(`Status:                ${report.status}`);
  console.log(`Duration:              ${(report.durationMs / 1000).toFixed(2)}s`);
  console.log(`Stale Runs Recovered:  ${report.staleRunsRecovered}`);

  if (report.status === 'SKIPPED_OVERLAP') {
    console.log(`Overlap Reason:        ${report.overlapReason}`);
  } else {
    console.log(`Jobs Discovered:       ${report.discovery.rawFetched} (new saved: ${report.discovery.newJobsSaved}, dupes skipped: ${report.discovery.duplicatesRemoved})`);
    console.log(`Jobs Evaluated:        ${report.evaluation.evaluatedCount}/${report.evaluation.jobsFoundToEvaluate} (eligible: ${report.evaluation.eligibleCount}, unclear: ${report.evaluation.unclearCount}, ineligible: ${report.evaluation.ineligibleCount})`);
    console.log(`Qualified / Selected:  ${report.selection.qualifiedCount} qualified -> ${report.selection.selectedCount} selected (limit: ${report.selection.configuredLimit})`);
    console.log(`Materials Prepared:    ${report.preparation.applicationsPrepared} apps moved to PENDING_REVIEW (CVs: ${report.preparation.cvGeneratedCount}, Cover Letters: ${report.preparation.coverLetterGeneratedCount}, Answers: ${report.preparation.answersGeneratedCount})`);
    console.log(`Telegram Alerts:       attempted=${report.notifications.attempted}, summary=${report.notifications.summarySent}, review=${report.notifications.reviewAlertSent}, noJobs=${report.notifications.noJobsAlertSent}, fail=${report.notifications.failureAlertSent}, deadlines=${report.notifications.deadlineAlertSent}, deduped=${report.notifications.deduplicatedCount}`);
  }

  if (report.errors.length > 0) {
    console.log('\nWarnings / Errors:');
    for (const err of report.errors) {
      console.log(`  - ${err}`);
    }
  }

  console.log('================================================================\n');

  await prisma.$disconnect();

  if (report.status === 'FAILED') {
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error('Fatal runner error:', err);
  releaseAutomationLock();
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
