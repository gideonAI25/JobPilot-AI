import { NextRequest, NextResponse } from 'next/server';
import { openAndPrefillApplication } from '@/services/browserAutomation';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));

    if (body.explicitUserAction !== true) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Browser automation requires explicit user confirmation via the Open & Pre-fill button.',
        },
        { status: 400 }
      );
    }

    const result = await openAndPrefillApplication({
      applicationId: id,
      targetUrl: typeof body.targetUrl === 'string' ? body.targetUrl : undefined,
      explicitUserAction: true,
      allowControlledTestPages: Boolean(body.allowControlledTestPages),
      sessionConfig: {
        headless: false,
        keepOpen: true,
      },
    });

    return NextResponse.json(
      {
        success: result.success,
        result,
        error: result.error,
      },
      { status: result.success ? 200 : 400 }
    );
  } catch (error) {
    console.error('Failed to execute Open & Pre-fill:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Server error launching browser automation.',
      },
      { status: 500 }
    );
  }
}
