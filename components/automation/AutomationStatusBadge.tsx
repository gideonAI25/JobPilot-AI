'use client';

import React from 'react';

interface AutomationStatusBadgeProps {
  status: string;
}

export function AutomationStatusBadge({ status }: AutomationStatusBadgeProps) {
  const norm = (status || 'PENDING').toUpperCase();

  let classes =
    'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700';

  if (norm === 'COMPLETED') {
    classes =
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800';
  } else if (norm === 'PARTIAL_SUCCESS') {
    classes =
      'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800';
  } else if (norm === 'FAILED') {
    classes =
      'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800';
  } else if (norm === 'RUNNING') {
    classes =
      'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800 animate-pulse';
  }

  return (
    <span
      className={`inline-flex items-center text-[10px] font-bold uppercase px-2 py-0.5 rounded-md border tracking-wide shrink-0 ${classes}`}
    >
      {norm.replace(/_/g, ' ')}
    </span>
  );
}
