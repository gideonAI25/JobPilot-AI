import { NextRequest, NextResponse } from 'next/server';
import {
  getAutomationDashboardData,
  setAutomationEnabled,
} from '@/services/automation';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');
  const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 50, 1), 100) : 50;

  try {
    const data = await getAutomationDashboardData(limit);
    return NextResponse.json({
      success: true,
      data,
    });
  } catch (error) {
    console.error('Failed to fetch automation telemetry:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Database error loading automation telemetry.',
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    if (typeof body?.isEnabled !== 'boolean') {
      return NextResponse.json(
        { success: false, error: 'isEnabled (boolean) is required.' },
        { status: 400 }
      );
    }

    const result = await setAutomationEnabled(body.isEnabled, 'CANDIDATE_DASHBOARD');
    const data = await getAutomationDashboardData(50);

    return NextResponse.json({
      success: true,
      toggleResult: result,
      data,
    });
  } catch (error) {
    console.error('Failed to toggle automation setting:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Error updating automation configuration.',
      },
      { status: 500 }
    );
  }
}
