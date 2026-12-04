// HR rules as pure functions.

import { addDays } from './money';

/** Working days (Monday to Friday) from start to end, inclusive, leaving out days the school is closed. */
export function workingDays(start: string, end: string, closed: Set<string> = new Set()): number {
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const day = new Date(d + 'T00:00:00Z').getUTCDay();
    if (day !== 0 && day !== 6 && !closed.has(d)) n++;
  }
  return n;
}

/** Last calendar day of a month ('YYYY-MM') as 'YYYY-MM-DD'. */
export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** Working days of a leave that fall inside a month ('YYYY-MM'). */
export function workingDaysInMonth(start: string, end: string, month: string, closed: Set<string> = new Set()): number {
  const first = `${month}-01`;
  const last = lastDayOfMonth(month);
  const from = start > first ? start : first;
  const to = end < last ? end : last;
  return from > to ? 0 : workingDays(from, to, closed);
}

/** DUMMY RULE: one day of unpaid leave deducts one thirtieth of the monthly base, to the nearest baht. */
export function unpaidDeduction(baseSalary: number, days: number, divisor = 30): number {
  return Math.round((baseSalary / divisor) * days / 100) * 100;
}
