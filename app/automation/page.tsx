import { getDashboardOverviewData } from '@/services/server/dashboardService';
import { getAutomationDashboardData } from '@/services/automation';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { AutomationWorkspace } from '@/components/automation/AutomationWorkspace';

export const instant = false;

export default async function AutomationPage() {
  const [data, automationData] = await Promise.all([
    getDashboardOverviewData(),
    getAutomationDashboardData(50),
  ]);

  return (
    <DashboardShell
      title="Automation"
      subtitle="Monitor scheduled reliability, inspect run history, toggle schedule status, and execute manual runs"
      profile={data.profile}
      stats={data.stats}
      notifications={data.notifications}
    >
      <AutomationWorkspace initialData={automationData} />
    </DashboardShell>
  );
}
