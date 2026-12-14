'use client';

import React, { useState } from 'react';
import {
  TelegramConfigStatus,
  TelegramConnectionTestResult,
  NotificationHistoryEntry,
} from '@/services/notifications/types';
import {
  BellIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  SendIcon,
  ClockIcon,
  HistoryIcon,
} from '@/components/icons/Icons';

interface TelegramSettingsCardProps {
  initialConfig: TelegramConfigStatus;
  initialHistory: NotificationHistoryEntry[];
}

export function TelegramSettingsCard({
  initialConfig,
  initialHistory,
}: TelegramSettingsCardProps) {
  const [config, setConfig] = useState<TelegramConfigStatus>(initialConfig);
  const [history, setHistory] = useState<NotificationHistoryEntry[]>(initialHistory);
  const [isTesting, setIsTesting] = useState(false);
  const [isCheckingDeadlines, setIsCheckingDeadlines] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [testResult, setTestResult] = useState<TelegramConnectionTestResult | null>(
    null
  );
  const [deadlineMessage, setDeadlineMessage] = useState<string | null>(null);
  const [deadlineError, setDeadlineError] = useState<string | null>(null);

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    setDeadlineMessage(null);
    setDeadlineError(null);
    try {
      const res = await fetch('/api/notifications/telegram/test', {
        method: 'POST',
      });
      const data = await res.json();
      if (data.config) setConfig(data.config);
      if (Array.isArray(data.history)) setHistory(data.history);

      if (data.result) {
        setTestResult(data.result);
      } else {
        setTestResult({
          success: Boolean(data.success),
          latencyMs: 0,
          error: data.error || 'Telegram connection test failed.',
        });
      }
    } catch (err) {
      setTestResult({
        success: false,
        latencyMs: 0,
        error:
          err instanceof Error
            ? err.message
            : 'Network error communicating with JobPilot server.',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleCheckDeadlines = async () => {
    setIsCheckingDeadlines(true);
    setDeadlineMessage(null);
    setDeadlineError(null);
    try {
      const res = await fetch('/api/notifications/deadlines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ windowHours: 72 }),
      });
      const data = await res.json();
      if (data.config) setConfig(data.config);
      if (Array.isArray(data.history)) setHistory(data.history);

      if (!res.ok || !data.success) {
        setDeadlineError(data.error || 'Failed to check upcoming deadlines.');
        return;
      }

      if (data.upcomingCount === 0) {
        setDeadlineMessage(
          'No active applications or eligible jobs have deadlines within the next 72 hours.'
        );
      } else if (data.notificationResult?.deduplicated) {
        setDeadlineMessage(
          `Found ${data.upcomingCount} upcoming deadline(s); alert was already sent earlier today (duplicate prevented).`
        );
      } else if (data.notificationResult?.success) {
        setDeadlineMessage(
          `Sent deadline alert for ${data.upcomingCount} upcoming opportunity deadline(s).`
        );
      } else {
        setDeadlineError(
          `Found ${data.upcomingCount} upcoming deadline(s), but Telegram delivery failed: ${
            data.notificationResult?.error || 'Unknown delivery error'
          }`
        );
      }
    } catch (err) {
      setDeadlineError(
        err instanceof Error ? err.message : 'Error checking upcoming deadlines.'
      );
    } finally {
      setIsCheckingDeadlines(false);
    }
  };

  const handleRefreshHistory = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch('/api/notifications?limit=15');
      const data = await res.json();
      if (data.success) {
        if (data.config) setConfig(data.config);
        if (Array.isArray(data.history)) setHistory(data.history);
      }
    } catch (err) {
      console.error('Error refreshing notifications:', err);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Telegram Configuration & Test Card */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 border border-sky-200 dark:border-sky-800 shrink-0">
              <BellIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Telegram Notifications (MVP Alerts Only)
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Receive alerts for automation runs, new applications awaiting review, and approaching deadlines.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border self-start sm:self-center shrink-0 ${
              config.isReady
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800'
            }`}
          >
            {config.isReady ? (
              <>
                <CheckCircleIcon className="w-3.5 h-3.5" />
                <span>Ready</span>
              </>
            ) : (
              <>
                <AlertCircleIcon className="w-3.5 h-3.5" />
                <span>Setup Required</span>
              </>
            )}
          </span>
        </div>

        {/* Server-Side Environment Variables Status */}
        <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-4 bg-zinc-50/40 dark:bg-zinc-800/20">
          <div className="flex items-center justify-between py-3">
            <div>
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
                TELEGRAM_BOT_TOKEN
              </span>
              <p className="text-[11px] text-zinc-500">
                Bot API secret kept strictly server-side (never exposed to browser)
              </p>
            </div>
            {config.botTokenConfigured ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                <CheckCircleIcon className="w-3 h-3" />
                Configured
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                Missing in .env
              </span>
            )}
          </div>

          <div className="flex items-center justify-between py-3">
            <div>
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 font-mono">
                TELEGRAM_CHAT_ID
              </span>
              <p className="text-[11px] text-zinc-500">
                Destination Telegram chat or user ID for receiving alerts
              </p>
            </div>
            {config.chatIdConfigured ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 font-mono">
                <CheckCircleIcon className="w-3 h-3" />
                {config.maskedChatId}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                Missing in .env
              </span>
            )}
          </div>

          <div className="flex items-center justify-between py-3 text-xs">
            <span className="text-zinc-600 dark:text-zinc-400 font-medium">
              Delivery Summary
            </span>
            <div className="flex items-center gap-3 text-[11px] font-semibold">
              <span className="text-emerald-600 dark:text-emerald-400">
                {config.recentCounts.sent} Sent
              </span>
              <span className="text-rose-600 dark:text-rose-400">
                {config.recentCounts.failed} Failed
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                {config.recentCounts.pending} Pending
              </span>
            </div>
          </div>
        </div>

        {/* Setup Guide & MVP Notice */}
        <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/80 dark:border-zinc-800 text-xs space-y-2">
          <div className="font-bold text-zinc-800 dark:text-zinc-200">
            How to Configure Telegram Notifications
          </div>
          <ol className="list-decimal list-inside space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <li>
              Message <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">@BotFather</span> on Telegram and run <span className="font-mono">/newbot</span> to obtain your bot token.
            </li>
            <li>
              Start a chat with your new bot, then retrieve your numeric Chat ID (for example via <span className="font-mono">getUpdates</span> or <span className="font-mono">@userinfobot</span>).
            </li>
            <li>
              Set <span className="font-mono">TELEGRAM_BOT_TOKEN</span> and <span className="font-mono">TELEGRAM_CHAT_ID</span> in your local <span className="font-mono">.env</span> file and restart the Next.js server.
            </li>
          </ol>
          <p className="text-[11px] text-zinc-500 pt-1 border-t border-zinc-200/70 dark:border-zinc-700/60">
            <strong>Human-in-the-Loop Policy:</strong> Telegram delivers alerts only. Application material editing, approval, and submission confirmation stay inside the JobPilot dashboard.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleTestConnection}
            disabled={isTesting}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:opacity-50 transition-colors shadow-xs"
          >
            <SendIcon className={`w-3.5 h-3.5 ${isTesting ? 'animate-pulse' : ''}`} />
            <span>
              {isTesting ? 'Testing Connection...' : 'Test Telegram Connection'}
            </span>
          </button>

          <button
            onClick={handleCheckDeadlines}
            disabled={isCheckingDeadlines}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 text-xs font-semibold transition-colors"
          >
            <ClockIcon className="w-3.5 h-3.5" />
            <span>
              {isCheckingDeadlines
                ? 'Checking Deadlines...'
                : 'Check Upcoming Deadlines (72h)'}
            </span>
          </button>
        </div>

        {/* Test Result Feedback */}
        {testResult && (
          <div
            className={`p-4 rounded-xl border text-xs space-y-1 ${
              testResult.success
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              {testResult.success ? (
                <CheckCircleIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertCircleIcon className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              )}
              <span>
                {testResult.success
                  ? 'Telegram Connection Test Succeeded'
                  : 'Telegram Connection Test Failed'}
              </span>
            </div>
            {testResult.success ? (
              <div className="pl-6 text-[11px] space-y-0.5">
                <p>
                  Verified bot{' '}
                  <span className="font-mono font-semibold">
                    @{testResult.botUsername || 'JobPilotBot'}
                  </span>{' '}
                  and delivered a test message ({testResult.latencyMs}ms).
                </p>
                {testResult.externalMessageId && (
                  <p className="font-mono text-emerald-700 dark:text-emerald-400">
                    Telegram Message ID: {testResult.externalMessageId}
                  </p>
                )}
              </div>
            ) : (
              <p className="pl-6 text-[11px]">{testResult.error}</p>
            )}
          </div>
        )}

        {/* Deadline Check Feedback */}
        {deadlineMessage && (
          <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-900 dark:text-indigo-200 font-medium">
            {deadlineMessage}
          </div>
        )}

        {deadlineError && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-900 dark:text-rose-200 font-medium">
            {deadlineError}
          </div>
        )}
      </div>

      {/* Notification History Card */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HistoryIcon className="w-4 h-4 text-zinc-500" />
            <div>
              <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Notification Delivery History ({history.length})
              </h2>
              <p className="text-[11px] text-zinc-500">
                Recent alerts persisted to SQLite NotificationLog with deduplication tracking
              </p>
            </div>
          </div>

          <button
            onClick={handleRefreshHistory}
            disabled={isRefreshing}
            className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
          >
            {isRefreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {history.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-400 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl">
            No notifications logged yet. Run a Telegram connection test or automation pipeline to see delivery records here.
          </div>
        ) : (
          <div className="space-y-3">
            {history.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                        item.status === 'SENT'
                          ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                          : item.status === 'FAILED'
                          ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                          : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {item.status}
                    </span>
                    <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-700 text-zinc-700 dark:text-zinc-300">
                      {item.notificationType}
                    </span>
                    {item.runId && (
                      <span className="font-mono text-[10px] text-zinc-500">
                        Run: {item.runId}
                      </span>
                    )}
                    {item.externalId && (
                      <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                        Msg #{item.externalId}
                      </span>
                    )}
                  </div>

                  <span className="text-[11px] text-zinc-400 font-mono">
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>

                <pre className="text-[11px] text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap font-sans leading-relaxed bg-white dark:bg-zinc-900 p-2.5 rounded-lg border border-zinc-100 dark:border-zinc-800">
                  {item.message}
                </pre>

                {item.error && (
                  <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                    Error: {item.error}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
