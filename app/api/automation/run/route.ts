import { NextRequest, NextResponse } from 'next/server';
import {
  runAutomationPipeline,
  getAutomationDashboardData,
} from '@/services/automation';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const maxEvaluationsPerRun =
      typeof body.maxEvaluationsPerRun === 'number' && body.maxEvaluationsPerRun >= 0
        ? body.maxEvaluationsPerRun
        : 25;
    const maxSelectionLimit =
      typeof body.maxSelectionLimit === 'number' && body.maxSelectionLimit >= 0
        ? body.maxSelectionLimit
        : 3;

    const report = await runAutomationPipeline({
      trigger: 'MANUAL',
      skipDiscovery: Boolean(body.skipDiscovery),
      maxEvaluationsPerRun,
      selectionConfig: { maxSelectionLimit },
      notifyTelegram:
        typeof body.notifyTelegram === 'boolean' ? body.notifyTelegram : undefined,
      checkDeadlines:
        typeof body.checkDeadlines === 'boolean' ? body.checkDeadlines : true,
    });

    const data = await getAutomationDashboardData(50);

    if (report.status === 'SKIPPED_OVERLAP') {
      return NextResponse.json(
        {
          success: false,
          overlap: true,
          error: report.overlapReason || 'Another automation run is currently in progress.',
          report,
          data,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: report.status !== 'FAILED',
      report,
      data,
      error: report.status === 'FAILED' ? report.errors[0] || 'Automation run failed.' : undefined,
    });
  } catch (error) {
    console.error('Failed to trigger manual automation run:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Server error running automation pipeline.',
      },
      { status: 500 }
    );
  }
}
