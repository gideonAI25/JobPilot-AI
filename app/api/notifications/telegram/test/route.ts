import { NextResponse } from 'next/server';
import {
  testTelegramConnection,
  getTelegramConfigStatus,
  getNotificationHistory,
} from '@/services/notifications';

export async function POST() {
  try {
    const result = await testTelegramConnection();
    const [config, history] = await Promise.all([
      getTelegramConfigStatus(),
      getNotificationHistory(10),
    ]);

    return NextResponse.json(
      {
        success: result.success,
        result,
        config,
        history,
        error: result.error,
      },
      { status: result.success ? 200 : 400 }
    );
  } catch (error) {
    console.error('Failed to execute Telegram connection test:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Server error testing Telegram connection.',
      },
      { status: 500 }
    );
  }
}
