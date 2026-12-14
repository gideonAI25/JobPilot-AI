import { NextRequest, NextResponse } from 'next/server';
import {
  checkAndNotifyUpcomingDeadlines,
  getNotificationHistory,
  getTelegramConfigStatus,
} from '@/services/notifications';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const windowHours =
      typeof body.windowHours === 'number' && body.windowHours > 0
        ? body.windowHours
        : 72;

    const outcome = await checkAndNotifyUpcomingDeadlines({
      windowHours,
      allowDuplicate: Boolean(body.allowDuplicate),
      runId: typeof body.runId === 'string' ? body.runId : undefined,
    });

    const [config, history] = await Promise.all([
      getTelegramConfigStatus(),
      getNotificationHistory(10),
    ]);

    return NextResponse.json({
      success: true,
      checkedCount: outcome.checkedCount,
      upcomingCount: outcome.upcomingItems.length,
      upcomingItems: outcome.upcomingItems,
      notificationResult: outcome.notificationResult,
      config,
      history,
    });
  } catch (error) {
    console.error('Failed to check upcoming deadlines:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Server error checking upcoming deadlines.',
      },
      { status: 500 }
    );
  }
}
