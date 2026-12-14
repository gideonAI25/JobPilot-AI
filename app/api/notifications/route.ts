import { NextRequest, NextResponse } from 'next/server';
import {
  getTelegramConfigStatus,
  getNotificationHistory,
} from '@/services/notifications';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');
  const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 20, 1), 100) : 20;

  try {
    const [config, history] = await Promise.all([
      getTelegramConfigStatus(),
      getNotificationHistory(limit),
    ]);

    return NextResponse.json({
      success: true,
      config,
      history,
    });
  } catch (error) {
    console.error('Failed to fetch notification status:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Database error loading notification status.',
      },
      { status: 500 }
    );
  }
}
