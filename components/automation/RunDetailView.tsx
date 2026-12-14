'use client';

import React from 'react';
import Link from 'next/link';
import { AutomationRunDetailData } from '@/services/automation/automationTelemetryService';
import { AutomationStatusBadge } from '@/components/automation/AutomationStatusBadge';
import {
  ArrowLeftIcon,
  ClockIcon,
  AlertCircleIcon,
  HistoryIcon,
  BellIcon,
} from '@/components/icons/Icons';

interface RunDetailViewProps {
  detail: AutomationRunDetailData;
}

export function RunDetailView({ detail }: RunDetailViewProps) {
  const { run, activityLogs, notifications } = detail;

  const formatDuration = (ms: number | null) => {
    if (ms === null) return 'In progress / Unknown';
    if (ms < 1000) return `${ms}ms`;
    const sec = ms / 1000;
    if (sec < 60) return `${sec.toFixed(2)}s`;
    const mins = Math.floor(sec / 60);
    const remSec = Math.round(sec % 60);
    return `${mins}m ${remSec}s`;
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/automation"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
        >
          <ArrowLeftIcon className="w-3.5 h-3.5" />
          <span>Back to Automation Overview</span>
        </Link>
      </div>

      {/* Header Card */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <AutomationStatusBadge status={run.status} />
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                {run.runType}
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
                Trigger: {run.trigger}
              </span>
            </div>

            <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 font-mono">
              Run {run.id}
            </h2>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500">
              <span className="flex items-center gap-1">
                <ClockIcon className="w-3.5 h-3.5" />
                Started: <strong className="text-zinc-800 dark:text-zinc-200">{run.startTimeWat}</strong>
              </span>
              <span>
                Completed:{' '}
                <strong className="text-zinc-800 dark:text-zinc-200">
                  {run.completionTimeWat || '—'}
                </strong>
              </span>
              <span>
                Duration:{' '}
                <strong className="text-zinc-800 dark:text-zinc-200">
                  {formatDuration(run.durationMs)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2">
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800">
            <span className="text-[10px] uppercase font-bold text-zinc-400 block">
              Jobs Discovered
            </span>
            <span className="text-xl font-bold text-zinc-900 dark:text-zinc-100">
              {run.discoveredJobs}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800">
            <span className="text-[10px] uppercase font-bold text-zinc-400 block">
              Duplicates Removed
            </span>
            <span className="text-xl font-bold text-zinc-700 dark:text-zinc-300">
              {run.duplicatesRemoved}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800">
            <span className="text-[10px] uppercase font-bold text-indigo-600 dark:text-indigo-400 block">
              Jobs Evaluated
            </span>
            <span className="text-xl font-bold text-indigo-700 dark:text-indigo-400">
              {run.evaluatedJobs}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800">
            <span className="text-[10px] uppercase font-bold text-zinc-500 block">
              Qualified Jobs
            </span>
            <span className="text-xl font-bold text-zinc-900 dark:text-zinc-100">
              {run.qualifiedJobs}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800">
            <span className="text-[10px] uppercase font-bold text-emerald-600 dark:text-emerald-400 block">
              Apps Prepared
            </span>
            <span className="text-xl font-bold text-emerald-700 dark:text-emerald-400">
              {run.preparedApplications}
            </span>
          </div>
        </div>
      </div>

      {/* Errors Panel (if any) */}
      {run.errors.length > 0 && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300">
            <AlertCircleIcon className="w-4 h-4" />
            <span>Errors &amp; Warnings Recorded ({run.errors.length})</span>
          </div>
          <ul className="space-y-1.5 text-xs text-rose-900 dark:text-rose-200 font-mono list-disc list-inside">
            {run.errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Linked Notifications */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <BellIcon className="w-4 h-4 text-zinc-500" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Notifications Dispatched for This Run ({notifications.length})
          </h3>
        </div>

        {notifications.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No Telegram notifications recorded for this run ID.
          </p>
        ) : (
          <div className="space-y-3">
            {notifications.map((n) => (
              <div
                key={n.id}
                className="p-3.5 rounded-xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800 text-xs space-y-2"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                        n.status === 'SENT'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                      }`}
                    >
                      {n.status}
                    </span>
                    <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">
                      {n.notificationType}
                    </span>
                    {n.externalId && (
                      <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                        Msg #{n.externalId}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-zinc-400">
                    {new Date(n.createdAt).toLocaleString()}
                  </span>
                </div>
                <pre className="text-[11px] font-sans whitespace-pre-wrap text-zinc-700 dark:text-zinc-300 bg-white dark:bg-zinc-900 p-2.5 rounded-lg border border-zinc-100 dark:border-zinc-800">
                  {n.message}
                </pre>
                {n.error && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    Error: {n.error}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Chronological Activity Log Trace */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <HistoryIcon className="w-4 h-4 text-zinc-500" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Execution Event Trace ({activityLogs.length})
          </h3>
        </div>

        {activityLogs.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No granular ActivityLog events recorded for this run.
          </p>
        ) : (
          <div className="space-y-2.5">
            {activityLogs.map((log) => (
              <div
                key={log.id}
                className="p-3 rounded-xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-100 dark:border-zinc-800 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                        log.level === 'ERROR'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                          : log.level === 'WARN'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                          : 'bg-zinc-200 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {log.level}
                    </span>
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                      {log.action}
                    </span>
                    {log.entityType && (
                      <span className="text-[10px] font-mono text-zinc-400">
                        {log.entityType}
                        {log.entityId ? `:${log.entityId}` : ''}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-zinc-400">
                    {log.createdAtWat}
                  </span>
                </div>
                {log.details && (
                  <pre className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400 whitespace-pre-wrap break-all">
                    {log.details}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
