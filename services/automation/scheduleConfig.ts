/**
 * Nigeria (West Africa Time, WAT = UTC+1, no daylight saving time) schedule config.
 * Scheduled runs occur 3 times daily: 9:00 AM, 3:00 PM, and 9:00 PM WAT.
 */
export const WAT_TIMEZONE = 'Africa/Lagos';
export const WAT_UTC_OFFSET_HOURS = 1;
export const SCHEDULED_WAT_HOURS = [9, 15, 21] as const;

export interface ScheduledSlotInfo {
  nextRunUtc: Date;
  nextRunWatFormatted: string;
  scheduleSummary: string;
}

/**
 * Computes the next scheduled run Date (in UTC) corresponding to
 * 09:00, 15:00, or 21:00 West Africa Time (UTC+1).
 */
export function getNextWATRunTime(fromDate: Date = new Date()): Date {
  const offsetMs = WAT_UTC_OFFSET_HOURS * 60 * 60 * 1000;
  // Shift timestamp into WAT wall-clock representation as UTC fields
  const watNow = new Date(fromDate.getTime() + offsetMs);

  const year = watNow.getUTCFullYear();
  const month = watNow.getUTCMonth();
  const day = watNow.getUTCDate();

  for (const hour of SCHEDULED_WAT_HOURS) {
    const candidateWatWall = Date.UTC(year, month, day, hour, 0, 0, 0);
    if (candidateWatWall > watNow.getTime()) {
      return new Date(candidateWatWall - offsetMs);
    }
  }

  // Otherwise first slot tomorrow (09:00 WAT)
  const tomorrowFirstSlotWat = Date.UTC(
    year,
    month,
    day + 1,
    SCHEDULED_WAT_HOURS[0],
    0,
    0,
    0
  );
  return new Date(tomorrowFirstSlotWat - offsetMs);
}

/**
 * Formats any UTC Date in West Africa Time (Nigeria, WAT).
 */
export function formatDateInWAT(date: Date): string {
  const offsetMs = WAT_UTC_OFFSET_HOURS * 60 * 60 * 1000;
  const watDate = new Date(date.getTime() + offsetMs);
  const year = watDate.getUTCFullYear();
  const month = String(watDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(watDate.getUTCDate()).padStart(2, '0');
  const hour24 = watDate.getUTCHours();
  const minute = String(watDate.getUTCMinutes()).padStart(2, '0');
  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;

  return `${year}-${month}-${day} ${hour12}:${minute} ${ampm} WAT`;
}

/**
 * Returns schedule metadata for dashboard and CLI reporting.
 */
export function getScheduleInfo(fromDate: Date = new Date()): ScheduledSlotInfo {
  const nextRunUtc = getNextWATRunTime(fromDate);
  return {
    nextRunUtc,
    nextRunWatFormatted: formatDateInWAT(nextRunUtc),
    scheduleSummary: 'Daily at 9:00 AM, 3:00 PM, and 9:00 PM WAT (Africa/Lagos, UTC+1)',
  };
}
