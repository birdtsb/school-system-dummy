import Link from 'next/link';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { StatusPill } from '@/components/StatusPill';

export const dynamic = 'force-dynamic';

type Row = {
  id: number; number: string; child: string; class: string; term: string;
  total: number; paid: number; due_date: string; status: string; kind: string; overdue: number; family_id: number;
};

export default async function Invoices({ searchParams }: { searchParams: Promise<{ msg?: string; show?: string }> }) {
  const user = await guard('billing');
  const { msg, show } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const rows = await q<Row>(
    `select i.id, i.number, i.kind, c.name as child, cy.class_name as class, y.name || ' ' || t.name as term, i.total, i.due_date, i.status,
            invoice_paid(i.id) as paid, invoice_overdue(i.id, $2::date) as overdue, i.family_id
       from invoice i
       join child c on c.id = i.child_id
       join term t on t.id = i.term_id
       join academic_year y on y.id = t.year_id
       join child_year cy on cy.child_id = c.id and cy.year_id = t.year_id
      where i.entity_id = $1 order by i.number`, [entity.id, today]);
  const shown = show === 'open' ? rows.filter((r) => r.total > r.paid) : rows;
  const total = shown.reduce((s, r) => s + r.total, 0);
  const paid = shown.reduce((s, r) => s + r.paid, 0);

  return (
    <>
      <h1>Invoices</h1>
      <p className="sub">
        School {entity.code} · {rows.length} issued ·{' '}
        {show === 'open' ? <Link href="/invoices">show all</Link> : <Link href="/invoices?show=open">show unpaid only</Link>}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {rows.length === 0 ? (
        <div className="panel">No invoices yet. Issue a term from the <Link href="/dashboard">demo walkthrough</Link>.</div>
      ) : (
        <div className="panel scroll">
          <table>
            <thead>
              <tr><th>Invoice</th><th>Child</th><th>Class</th><th>Term</th><th className="num">Total</th><th className="num">Settled</th><th className="num">Outstanding</th><th>Due</th><th>Status</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/invoices/${r.id}`}>{r.number}</Link>{r.kind === 'club' && <> <span className="pill warn">clubs</span></>}</td>
                  <td><Link href={`/families/${r.family_id}`}>{r.child}</Link></td>
                  <td>{r.class}</td>
                  <td>{r.term}</td>
                  <td className="num">{fmt(r.total)}</td>
                  <td className="num">{fmt(r.paid)}</td>
                  <td className="num">{fmt(r.total - r.paid)}</td>
                  <td>{r.due_date}</td>
                  <td><StatusPill status={r.status} overdue={r.overdue > 0} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={4}>{shown.length} invoices</td><td className="num">{fmt(total)}</td><td className="num">{fmt(paid)}</td><td className="num">{fmt(total - paid)}</td><td colSpan={2} /></tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}
