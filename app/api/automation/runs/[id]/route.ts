import { NextRequest, NextResponse } from 'next/server';
import { getAutomationRunDetail } from '@/services/automation';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const detail = await getAutomationRunDetail(id);

    if (!detail) {
      return NextResponse.json(
        { success: false, error: 'Automation run record not found.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      detail,
    });
  } catch (error) {
    console.error('Failed to fetch run detail:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Database error loading automation run detail.',
      },
      { status: 500 }
    );
  }
}
