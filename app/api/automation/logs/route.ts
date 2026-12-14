import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { readSchedulerLogFile } from '@/services/automation';
import { formatDateInWAT } from '@/services/automation/scheduleConfig';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const fileParam = searchParams.get('file') || undefined;
  const runIdParam = searchParams.get('runId') || undefined;

  try {
    const fileResult = readSchedulerLogFile(fileParam);

    const dbLogsRaw = await prisma.activityLog.findMany({
      where: runIdParam
        ? {
            OR: [
              { automationRunId: runIdParam },
              { entityType: 'AutomationRun', entityId: runIdParam },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'desc' },
      take: 60,
    });

    return NextResponse.json({
      success: true,
      schedulerLog: fileResult,
      activityLogs: dbLogsRaw.map((log) => ({
        id: log.id,
        automationRunId: log.automationRunId,
        level: log.level,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        details: log.details,
        createdAt: log.createdAt.toISOString(),
        createdAtWat: formatDateInWAT(new Date(log.createdAt)),
      })),
    });
  } catch (error) {
    console.error('Failed to read automation logs:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Error reading automation logs.',
      },
      { status: 500 }
    );
  }
}
