// All money is integer satang (1 THB = 100 satang).

export const THB = (baht: number) => Math.round(baht * 100);

export function fmt(satang: number): string {
  const sign = satang < 0 ? '-' : '';
  const abs = Math.abs(satang);
  const baht = Math.floor(abs / 100);
  const st = String(abs % 100).padStart(2, '0');
  return `${sign}${baht.toLocaleString('en-US')}.${st}`;
}

/** Round to the nearest multiple of `step` satang (half rounds up). */
export function roundTo(satang: number, step: number): number {
  return Math.round(satang / step) * step;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso.slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(toIso.slice(0, 10) + 'T00:00:00Z');
  return Math.round((b - a) / 86_400_000);
}
