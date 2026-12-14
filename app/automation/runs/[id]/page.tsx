import { notFound } from 'next/navigation';
import { getDashboardOverviewData } from '@/services/server/dashboardService';
import { getAutomationRunDetail } from '@/services/automation';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { RunDetailView } from '@/components/automation/RunDetailView';

export const instant = false;

export default async function AutomationRunDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const [dashboardData, detail] = await Promise.all([
    getDashboardOverviewData(),
    getAutomationRunDetail(id),
  ]);

  if (!detail) {
    notFound();
  }

  return (
    <DashboardShell
      title="Automation Run Detail"
      subtitle={`${detail.run.runType} (${detail.run.trigger}) — ${detail.run.startTimeWat}`}
      profile={dashboardData.profile}
      stats={dashboardData.stats}
      notifications={dashboardData.notifications}
    >
      <RunDetailView detail={detail} />
    </DashboardShell>
  );
}
