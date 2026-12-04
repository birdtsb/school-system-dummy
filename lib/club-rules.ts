// Club rules as pure functions.

import { addDays, roundTo } from './money';

export const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

/** Two time ranges on the same day clash when each starts before the other ends. Times are 'HH:MM'. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Every date in a range that falls on the weekday (1 = Monday). The caller leaves out days the school is closed. */
export function sessionDates(termStart: string, termEnd: string, weekday: number): string[] {
  const first = new Date(termStart + 'T00:00:00Z').getUTCDay(); // 0 = Sunday
  let date = addDays(termStart, (weekday - first + 7) % 7);
  const out: string[] = [];
  while (date <= termEnd) {
    out.push(date);
    date = addDays(date, 7);
  }
  return out;
}

/**
 * Club fee for a child (DUMMY RULE): the full term fee, or pro rata by sessions left when the
 * child joins after the first session, rounded to the nearest THB 100.
 */
export function clubFee(feePerTerm: number, remainingSessions: number, totalSessions: number, rounding = 100_00): number {
  if (totalSessions <= 0 || remainingSessions >= totalSessions) return feePerTerm;
  if (remainingSessions <= 0) return 0;
  return roundTo((feePerTerm * remainingSessions) / totalSessions, rounding);
}
