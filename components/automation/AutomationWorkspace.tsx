'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AutomationDashboardData,
  AutomationActivityEntry,
} from '@/services/automation/automationTelemetryService';
import { AutomationStatusBadge } from '@/components/automation/AutomationStatusBadge';
import {
  ZapIcon,
  ClockIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  FileTextIcon,
  EyeIcon,
  HistoryIcon,
  XIcon,
  ChevronRightIcon,
} from '@/components/icons/Icons';

interface AutomationWorkspaceProps {
  initialData: AutomationDashboardData;
}

export function AutomationWorkspace({ initialData }: AutomationWorkspaceProps) {
  const router = useRouter();
  const [data, setData] = useState<AutomationDashboardData>(initialData);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [isToggling, setIsToggling] = useState(false);
  const [isRunningManual, setIsRunningManual] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Logs Viewer Modal state
  const [isLogsModalOpen, setIsLogsModalOpen] = useState(false);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [selectedLogFile, setSelectedLogFile] = useState<string>('');
  const [schedulerLogContent, setSchedulerLogContent] = useState<string | null>(null);
  const [availableLogFiles, setAvailableLogFiles] = useState(
    initialData.availableLogFiles
  );
  const [modalDbLogs, setModalDbLogs] = useState<AutomationActivityEntry[]>(
    initialData.recentActivityLogs
  );
  const [logModalTab, setLogModalTab] = useState<'scheduler' | 'database'>('scheduler');

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/automation?limit=50');
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        setData(json.data);
        setAvailableLogFiles(json.data.availableLogFiles || []);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to refresh automation metrics.'
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleToggleAutomation = async () => {
    setIsToggling(true);
    setErrorMsg(null);
    setFeedback(null);
    const nextEnabled = !data.settings.isEnabled;

    try {
      const res = await fetch('/api/automation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEnabled: nextEnabled }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update automation setting.');
      }
      if (json.data) setData(json.data);
      setFeedback(
        json.toggleResult?.syncMessage ||
          `Scheduled automation ${nextEnabled ? 'enabled' : 'disabled'}.`
      );
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error updating automation status.'
      );
    } finally {
      setIsToggling(false);
    }
  };

  const handleTriggerManualRun = async () => {
    setIsRunningManual(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/automation/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (json.data) setData(json.data);

      if (res.status === 409 || json.overlap) {
        setErrorMsg(
          json.error ||
            'Another automation run is currently executing. Concurrent execution blocked.'
        );
        return;
      }

      if (!res.ok && !json.report) {
        throw new Error(json.error || 'Failed to execute manual automation run.');
      }

      const r = json.report;
      if (r) {
        setFeedback(
          `Manual run ${r.automationRunId} finished with status ${r.status}: ${r.discovery.rawFetched} discovered, ${r.evaluation.evaluatedCount} evaluated, ${r.preparation.applicationsPrepared} prepared.`
        );
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error executing manual automation run.'
      );
    } finally {
      setIsRunningManual(false);
    }
  };

  const handleOpenLogsModal = async (fileName?: string) => {
    setIsLogsModalOpen(true);
    setIsLoadingLogs(true);
    try {
      const query = fileName ? `?file=${encodeURIComponent(fileName)}` : '';
      const res = await fetch(`/api/automation/logs${query}`);
      const json = await res.json();
      if (res.ok && json.success) {
        setAvailableLogFiles(json.schedulerLog?.files || []);
        setSelectedLogFile(json.schedulerLog?.fileName || '');
        setSchedulerLogContent(json.schedulerLog?.content || null);
        setModalDbLogs(json.activityLogs || []);
        if (!json.schedulerLog?.content) {
          setLogModalTab('database');
        }
      }
    } catch (err) {
      console.error('Failed to load logs:', err);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  const filteredRuns =
    statusFilter === 'ALL'
      ? data.runs
      : data.runs.filter((r) => r.status === statusFilter);

  const formatDuration = (ms: number | null) => {
    if (ms === null) return '—';
    if (ms < 1000) return `${ms}ms`;
    const sec = ms / 1000;
    if (sec < 60) return `${sec.toFixed(1)}s`;
    const mins = Math.floor(sec / 60);
    const remSec = Math.round(sec % 60);
    return `${mins}m ${remSec}s`;
  };

  return (
    <div className="space-y-6">
      {/* Control Command Header */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                data.settings.isEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  data.settings.isEnabled ? 'bg-emerald-500' : 'bg-zinc-400'
                }`}
              />
              {data.settings.isEnabled
                ? 'Scheduled Automation Enabled'
                : 'Scheduled Automation Disabled'}
            </span>

            {data.activeRunningRun && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 animate-pulse">
                Active Run: {data.activeRunningRun.id}
              </span>
            )}
          </div>

          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Schedule: <span className="font-medium">{data.settings.scheduleSummary}</span> • Next run:{' '}
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              {data.settings.nextScheduledRunWat}
            </span>
          </p>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={handleToggleAutomation}
            disabled={isToggling}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              data.settings.isEnabled
                ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70'
                : 'border-emerald-200 dark:border-emerald-800 bg-emerald-600 text-white hover:bg-emerald-700'
            } disabled:opacity-50`}
          >
            {isToggling
              ? 'Updating...'
              : data.settings.isEnabled
              ? 'Disable Scheduled Runs'
              : 'Enable Scheduled Runs'}
          </button>

          <button
            onClick={() => handleOpenLogsModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
          >
            <FileTextIcon className="w-3.5 h-3.5" />
            <span>View Run Logs</span>
          </button>

          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
          >
            {isRefreshing ? 'Refreshing...' : 'Refresh'}
          </button>

          <button
            onClick={handleTriggerManualRun}
            disabled={isRunningManual || Boolean(data.activeRunningRun)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:opacity-50 transition-colors shadow-xs"
          >
            <ZapIcon className={`w-3.5 h-3.5 ${isRunningManual ? 'animate-spin' : ''}`} />
            <span>
              {isRunningManual ? 'Running Pipeline...' : 'Trigger Manual Run'}
            </span>
          </button>
        </div>
      </div>

      {/* Feedback & Error Alerts */}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircleIcon className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{feedback}</span>
          </div>
          <button onClick={() => setFeedback(null)}>
            <XIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-900 dark:text-rose-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircleIcon className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)}>
            <XIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Aggregate Database Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-zinc-400 block">
            Total Runs
          </span>
          <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mt-1">
            {data.metrics.totalRuns}
          </div>
          <span className="text-[11px] text-zinc-500">All recorded runs</span>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-emerald-600 dark:text-emerald-400 block">
            Successful Runs
          </span>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">
            {data.metrics.successfulRuns}
          </div>
          <span className="text-[11px] text-zinc-500">
            {data.metrics.partialRuns > 0
              ? `Includes ${data.metrics.partialRuns} partial`
              : 'Completed cleanly'}
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-rose-600 dark:text-rose-400 block">
            Failed Runs
          </span>
          <div className="text-2xl font-bold text-rose-700 dark:text-rose-400 mt-1">
            {data.metrics.failedRuns}
          </div>
          <span className="text-[11px] text-zinc-500">Errors / aborted</span>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-zinc-400 block">
            Jobs Discovered
          </span>
          <div className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mt-1">
            {data.metrics.jobsDiscovered}
          </div>
          <span className="text-[11px] text-zinc-500">
            {data.metrics.duplicatesRemoved} dupes skipped
          </span>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-indigo-600 dark:text-indigo-400 block">
            Jobs Evaluated
          </span>
          <div className="text-2xl font-bold text-indigo-700 dark:text-indigo-400 mt-1">
            {data.metrics.jobsEvaluated}
          </div>
          <span className="text-[11px] text-zinc-500">AI fit scored</span>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-purple-600 dark:text-purple-400 block">
            Apps Prepared
          </span>
          <div className="text-2xl font-bold text-purple-700 dark:text-purple-400 mt-1">
            {data.metrics.applicationsPrepared}
          </div>
          <span className="text-[11px] text-zinc-500">Sent to review queue</span>
        </div>
      </div>

      {/* Last Successful Run vs Last Failed Run */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CheckCircleIcon className="w-4 h-4 text-emerald-600" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                Last Successful Run
              </h3>
            </div>
            {data.lastSuccessfulRun && (
              <AutomationStatusBadge status={data.lastSuccessfulRun.status} />
            )}
          </div>

          {data.lastSuccessfulRun ? (
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                {data.lastSuccessfulRun.startTimeWat}
              </div>
              <div className="text-[11px] text-zinc-500">
                {data.lastSuccessfulRun.runType} ({data.lastSuccessfulRun.trigger}) •{' '}
                {data.lastSuccessfulRun.discoveredJobs} discovered •{' '}
                {data.lastSuccessfulRun.evaluatedJobs} evaluated •{' '}
                {data.lastSuccessfulRun.preparedApplications} prepared
              </div>
              <Link
                href={`/automation/runs/${data.lastSuccessfulRun.id}`}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline pt-1"
              >
                <span>Inspect run {data.lastSuccessfulRun.id}</span>
                <ChevronRightIcon className="w-3 h-3" />
              </Link>
            </div>
          ) : (
            <p className="text-xs text-zinc-400 py-1">
              No successful automation runs recorded yet.
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircleIcon className="w-4 h-4 text-rose-600" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                Last Failed Run
              </h3>
            </div>
            {data.lastFailedRun && (
              <AutomationStatusBadge status={data.lastFailedRun.status} />
            )}
          </div>

          {data.lastFailedRun ? (
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                {data.lastFailedRun.startTimeWat}
              </div>
              <p className="text-[11px] text-rose-600 dark:text-rose-400 line-clamp-2">
                {data.lastFailedRun.errors[0] || 'Execution failed without error message.'}
              </p>
              <Link
                href={`/automation/runs/${data.lastFailedRun.id}`}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline pt-1"
              >
                <span>Inspect failure {data.lastFailedRun.id}</span>
                <ChevronRightIcon className="w-3 h-3" />
              </Link>
            </div>
          ) : (
            <p className="text-xs text-zinc-400 py-1">
              No failed automation runs recorded.
            </p>
          )}
        </div>
      </div>

      {/* Detailed Run History Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Run History ({filteredRuns.length})
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Complete database ledger of discovery, selection, and full pipeline executions
            </p>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {['ALL', 'COMPLETED', 'PARTIAL_SUCCESS', 'FAILED', 'RUNNING'].map(
              (status) => (
                <button
                  key={status}
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
                    statusFilter === status
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {status === 'ALL' ? 'All' : status.replace(/_/g, ' ')}
                </button>
              )
            )}
          </div>
        </div>

        {filteredRuns.length === 0 ? (
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-10 text-center">
            <ZapIcon className="w-6 h-6 text-zinc-400 mx-auto mb-2" />
            <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              No automation runs match this filter
            </p>
          </div>
        ) : (
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 dark:bg-zinc-800/60 border-b border-zinc-200 dark:border-zinc-800 text-[10px] uppercase tracking-wider text-zinc-500 font-bold">
                  <tr>
                    <th className="px-4 py-3">Run / Trigger</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Start Time</th>
                    <th className="px-4 py-3">Completion Time</th>
                    <th className="px-4 py-3 text-right">Discovered</th>
                    <th className="px-4 py-3 text-right">Dupes</th>
                    <th className="px-4 py-3 text-right">Evaluated</th>
                    <th className="px-4 py-3 text-right">Qualified</th>
                    <th className="px-4 py-3 text-right">Prepared</th>
                    <th className="px-4 py-3">Errors</th>
                    <th className="px-4 py-3 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {filteredRuns.map((run) => (
                    <tr
                      key={run.id}
                      className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {run.runType}
                        </div>
                        <div className="text-[10px] text-zinc-400 font-mono">
                          {run.trigger} • {run.id.slice(-8)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <AutomationStatusBadge status={run.status} />
                      </td>
                      <td className="px-4 py-3 text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
                        <div>{run.startTimeWat}</div>
                        <div className="text-[10px] text-zinc-400">
                          Duration: {formatDuration(run.durationMs)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-zinc-500 whitespace-nowrap">
                        {run.completionTimeWat || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-zinc-800 dark:text-zinc-200">
                        {run.discoveredJobs}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-zinc-500">
                        {run.duplicatesRemoved}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-indigo-600 dark:text-indigo-400">
                        {run.evaluatedJobs}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-zinc-700 dark:text-zinc-300">
                        {run.qualifiedJobs}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {run.preparedApplications}
                      </td>
                      <td className="px-4 py-3 max-w-[200px]">
                        {run.errors.length > 0 ? (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 truncate max-w-[190px]"
                            title={run.errors.join('\n')}
                          >
                            <AlertCircleIcon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {run.errors.length === 1
                                ? run.errors[0]
                                : `${run.errors.length} errors`}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-zinc-400">None</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/automation/runs/${run.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                        >
                          <EyeIcon className="w-3 h-3" />
                          <span>Details</span>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Recent Audit Activity Logs */}
      <div className="space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <HistoryIcon className="w-4 h-4 text-zinc-500" />
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              Recent Audit Activity ({data.recentActivityLogs.length})
            </h2>
          </div>
          <button
            onClick={() => handleOpenLogsModal()}
            className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Open Full Log Viewer
          </button>
        </div>

        {data.recentActivityLogs.length === 0 ? (
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-8 text-center">
            <ClockIcon className="w-6 h-6 text-zinc-400 mx-auto mb-2" />
            <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              No activity logs recorded
            </p>
          </div>
        ) : (
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.recentActivityLogs.slice(0, 12).map((log) => (
              <div
                key={log.id}
                className="py-2.5 flex items-center justify-between text-xs first:pt-0 last:pb-0 gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase shrink-0 ${
                      log.level === 'ERROR'
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                        : log.level === 'WARN'
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100 shrink-0">
                    {log.action}
                  </span>
                  {log.details && (
                    <span className="text-zinc-400 text-[11px] truncate">
                      — {log.details}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-zinc-400 font-mono shrink-0">
                  {log.createdAtWat}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Logs Viewer Modal */}
      {isLogsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-800/40">
              <div className="flex items-center gap-2">
                <FileTextIcon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  Automation &amp; Scheduler Logs
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setLogModalTab('scheduler')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                    logModalTab === 'scheduler'
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  Scheduler Log Files ({availableLogFiles.length})
                </button>
                <button
                  onClick={() => setLogModalTab('database')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                    logModalTab === 'database'
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  Database Activity Logs ({modalDbLogs.length})
                </button>
                <button
                  onClick={() => setIsLogsModalOpen(false)}
                  className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <XIcon className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 p-5 overflow-y-auto space-y-4">
              {isLoadingLogs ? (
                <div className="py-12 text-center text-xs text-zinc-400">
                  Loading logs...
                </div>
              ) : logModalTab === 'scheduler' ? (
                <div className="space-y-3">
                  {availableLogFiles.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                        Log File:
                      </span>
                      <select
                        value={selectedLogFile}
                        onChange={(e) => handleOpenLogsModal(e.target.value)}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs font-mono text-zinc-900 dark:text-zinc-100"
                      >
                        {availableLogFiles.map((f) => (
                          <option key={f.name} value={f.name}>
                            {f.name} ({Math.max(1, Math.round(f.sizeBytes / 1024))} KB)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {schedulerLogContent ? (
                    <pre className="p-4 rounded-xl bg-zinc-950 text-zinc-100 text-[11px] font-mono whitespace-pre-wrap overflow-x-auto leading-relaxed max-h-[60vh]">
                      {schedulerLogContent}
                    </pre>
                  ) : (
                    <div className="py-10 text-center text-xs text-zinc-400 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl">
                      No Windows Task Scheduler log files recorded yet in storage/logs/scheduler/.
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {modalDbLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[10px] px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200">
                            {log.level}
                          </span>
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {log.action}
                          </span>
                          {log.automationRunId && (
                            <Link
                              href={`/automation/runs/${log.automationRunId}`}
                              onClick={() => setIsLogsModalOpen(false)}
                              className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              Run: {log.automationRunId}
                            </Link>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-zinc-400">
                          {log.createdAtWat}
                        </span>
                      </div>
                      {log.details && (
                        <div className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 break-all">
                          {log.details}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
