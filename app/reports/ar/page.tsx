import { currentEntity, demoToday } from '@/lib/context';
import Link from 'next/link';
import { guard } from '@/lib/auth';
import { q } from '@/lib/db';
import { daysBetween, fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Row = { family_id: number; family: string; code: string; due_date: string; due: number; overdue: number; plan: boolean };

function reminder(daysLate: number): string {
  if (daysLate >= 14) return 'third reminder (+14)';
  if (daysLate >= 7) return 'second reminder (+7)';
  if (daysLate >= 0) return 'first reminder (due date)';
  return '';
}

export default async function ArAgeing() {
  const user = await guard('billing');
  const entity = await currentEntity();
  const today = await demoToday();
  // With an instalment plan, only instalments that have fallen due count as late.
  const rows = await q<Row>(
    `select * from (
       select f.id as family_id, f.name as family, f.code,
              invoice_due_since(i.id) as due_date, i.total - invoice_paid(i.id) as due, invoice_overdue(i.id, $2::date) as overdue,
              exists (select 1 from instalment_plan p where p.invoice_id = i.id and p.status = 'active') as plan
         from invoice i join family f on f.id = i.family_id where i.entity_id = $1) x
      where due > 0`, [entity.id, today]);

  type Bucket = { id: number; family: string; code: string; notDue: number; d1: number; d8: number; d15: number; worst: number; plan: boolean };
  const byFamily = new Map<string, Bucket>();
  for (const r of rows) {
    const late = r.overdue > 0 ? daysBetween(r.due_date, today) : -1;
    const b = byFamily.get(r.code) ?? { id: r.family_id, family: r.family, code: r.code, notDue: 0, d1: 0, d8: 0, d15: 0, worst: -1, plan: false };
    b.notDue += r.due - r.overdue;
    if (r.overdue > 0) {
      if (late <= 7) b.d1 += r.overdue;
      else if (late <= 14) b.d8 += r.overdue;
      else b.d15 += r.overdue;
    }
    b.worst = Math.max(b.worst, late);
    b.plan ||= r.plan;
    byFamily.set(r.code, b);
  }
  const list = [...byFamily.values()].sort((a, b) => b.d15 + b.d8 + b.d1 - (a.d15 + a.d8 + a.d1) || a.code.localeCompare(b.code));
  const sum = (k: 'notDue' | 'd1' | 'd8' | 'd15') => list.reduce((s, b) => s + b[k], 0);

  return (
    <>
      <h1>AR ageing by family</h1>
      <p className="sub">School {entity.code} · as at {today} · {list.length} families with a balance</p>
      {list.length === 0 ? <div className="panel">Nothing outstanding.</div> : (
        <div className="panel scroll">
          <table>
            <thead>
              <tr><th>Family</th><th className="num">Not yet due</th><th className="num">1–7 days late</th><th className="num">8–14 days late</th><th className="num">15+ days late</th><th className="num">Total</th><th>Reminder stage</th></tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.code}>
                  <td><Link href={`/families/${b.id}`}>{b.family}</Link> <span className="muted small">{b.code}</span> {b.plan && <span className="pill info">plan</span>}</td>
                  <td className="num">{b.notDue ? fmt(b.notDue) : ''}</td>
                  <td className="num">{b.d1 ? fmt(b.d1) : ''}</td>
                  <td className="num">{b.d8 ? fmt(b.d8) : ''}</td>
                  <td className="num">{b.d15 ? fmt(b.d15) : ''}</td>
                  <td className="num">{fmt(b.notDue + b.d1 + b.d8 + b.d15)}</td>
                  <td className="muted small">{reminder(b.worst)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td>Total</td><td className="num">{fmt(sum('notDue'))}</td><td className="num">{fmt(sum('d1'))}</td><td className="num">{fmt(sum('d8'))}</td><td className="num">{fmt(sum('d15'))}</td><td className="num">{fmt(sum('notDue') + sum('d1') + sum('d8') + sum('d15'))}</td><td /></tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}
