import Link from 'next/link';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { StatusPill } from '@/components/StatusPill';

export const dynamic = 'force-dynamic';

type Row = {
  id: number; number: string; child: string; class: string | null; term: string;
  total: number; paid: number; due_date: string; status: string; kind: string; overdue: number; family_id: number; receipts: string | null; receipt_id: number | null; cash_settled: number;
};

export default async function Invoices({ searchParams }: { searchParams: Promise<{ msg?: string; show?: string; run?: string }> }) {
  await guard('billing');
  const { msg, show, run } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const rows = await q<Row>(
    `select i.id, i.number, i.kind, c.name as child, cy.class_name as class, y.name || ' ' || t.name as term, i.total, i.due_date, i.status,
            invoice_paid(i.id) as paid, invoice_overdue(i.id, $2::date) as overdue, i.family_id,
            (select string_agg(r.number, ', ' order by r.id) from receipt r join payment_allocation a on a.payment_id = r.payment_id where a.invoice_id = i.id) as receipts,
            (select max(r.id) from receipt r join payment_allocation a on a.payment_id = r.payment_id where a.invoice_id = i.id) as receipt_id,
            (select coalesce(sum(a.amount), 0) from payment_allocation a join payment p on p.id = a.payment_id where a.invoice_id = i.id and p.channel <> 'credit_note')::bigint as cash_settled
       from invoice i
       join child c on c.id = i.child_id
       join term t on t.id = i.term_id
       join academic_year y on y.id = t.year_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = t.year_id
      where i.entity_id = $1 and ($3::int is null or i.billing_run_id = $3) order by i.number`, [entity.id, today, Number(run) || null]);
  const shown = show === 'open' ? rows.filter((r) => r.total > r.paid) : rows;
  // The check the school asked for: nothing settled with money or credit may be without a receipt.
  const noReceipt = rows.filter((r) => r.cash_settled > 0 && !r.receipts).length;
  const total = shown.reduce((s, r) => s + r.total, 0);
  const paid = shown.reduce((s, r) => s + r.paid, 0);

  return (
    <>
      <h1>Invoices</h1>
      <p className="sub">
        School {entity.code} · {rows.length} {run ? 'in this bundle' : 'issued'} ·{' '}
        {show === 'open' ? <Link href={run ? `/invoices?run=${run}` : '/invoices'}>show all</Link> : <Link href={`/invoices?show=open${run ? `&run=${run}` : ''}`}>show unpaid only</Link>}
        {run && <> · <Link href="/invoices">every invoice</Link> · <Link href={`/print/run/${run}`}>print the bundle</Link></>}
        {' '}· {noReceipt === 0 ? <span className="pill good">every payment has a receipt</span> : <span className="pill bad">{noReceipt} paid without a receipt</span>}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {rows.length === 0 ? (
        <div className="panel">No invoices yet. Issue a term under <Link href="/billing?tab=issue">Bill setup and issue</Link>.</div>
      ) : (
        <div className="panel scroll">
          <table>
            <thead>
              <tr><th>Invoice</th><th>Child</th><th>Class</th><th>Term</th><th className="num">Total</th><th className="num">Settled</th><th className="num">Outstanding</th><th>Due</th><th>Status</th><th>Receipt</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/invoices/${r.id}`}>{r.number}</Link>{r.kind === 'club' && <> <span className="pill warn">programmes</span></>}{r.kind === 'shop' && <> <span className="pill info">shop</span></>}</td>
                  <td><Link href={`/families/${r.family_id}`}>{r.child}</Link></td>
                  <td>{r.class ?? <span className="muted">not a student</span>}</td>
                  <td>{r.term}</td>
                  <td className="num">{fmt(r.total)}</td>
                  <td className="num">{fmt(r.paid)}</td>
                  <td className="num">{fmt(r.total - r.paid)}</td>
                  <td>{r.due_date}</td>
                  <td><StatusPill status={r.status} overdue={r.overdue > 0} /></td>
                  <td className="small">{r.receipt_id ? <Link href={`/print/receipt/${r.receipt_id}`}>{r.receipts}</Link> : r.paid > 0 ? <span className="muted">credit note</span> : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={4}>{shown.length} invoices</td><td className="num">{fmt(total)}</td><td className="num">{fmt(paid)}</td><td className="num">{fmt(total - paid)}</td><td colSpan={3} /></tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}
