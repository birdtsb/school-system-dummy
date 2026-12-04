// HR rules as pure functions.

import { addDays } from './money';

/** Working days (Monday to Friday) from start to end, inclusive. No public-holiday calendar in the dummy. */
export function workingDays(start: string, end: string): number {
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const day = new Date(d + 'T00:00:00Z').getUTCDay();
    if (day !== 0 && day !== 6) n++;
  }
  return n;
}

/** Working days of a leave that fall inside a month ('YYYY-MM'). */
export function workingDaysInMonth(start: string, end: string, month: string): number {
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const last = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const from = start > first ? start : first;
  const to = end < last ? end : last;
  return from > to ? 0 : workingDays(from, to);
}

/** DUMMY RULE: one day of unpaid leave deducts one thirtieth of the monthly base, to the nearest baht. */
export function unpaidDeduction(baseSalary: number, days: number): number {
  return Math.round((baseSalary / 30) * days / 100) * 100;
}
