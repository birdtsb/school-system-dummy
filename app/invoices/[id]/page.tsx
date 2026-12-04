import Link from 'next/link';
import { guard } from '@/lib/auth';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { currentEntity, demoToday } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { billPaymentPayload } from '@/lib/thaiqr';
import { payInvoiceByQr } from '../../actions';
import { StatusPill } from '@/components/StatusPill';

export const dynamic = 'force-dynamic';

type Inv = {
  id: number; number: string; issue_date: string; due_date: string; status: string; ref1: string; ref2: string; total: number; family_id: number; kind: string;
  child: string; child_code: string; class: string; family: string; term: string;
};
type LineRow = { description: string; unit_price: number; gross: number; discount: number; discount_reason: string | null; net: number; kind: string };
type PayRow = { paid_at: string; channel: string; amount: number; allocated: number; receipt: string; bank_ref: string | null };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await guard('invoice_view');
  const { id } = await params;
  const entity = await currentEntity();
  const today = await demoToday();
  const inv = await one<Inv>(
    `select i.*, c.name as child, c.code as child_code, cy.class_name as class, f.name as family, y.name || ' ' || t.name as term
       from invoice i
       join child c on c.id = i.child_id
       join family f on f.id = i.family_id
       join term t on t.id = i.term_id
       join academic_year y on y.id = t.year_id
       join child_year cy on cy.child_id = c.id and cy.year_id = t.year_id
      where i.id = $1 and i.entity_id = $2`, [Number(id), entity.id]);
  if (!inv) notFound();
  if (user.role === 'parent' && inv.family_id !== user.family_id) notFound();

  const lines = await q<LineRow>('select * from invoice_line where invoice_id = $1 order by id', [inv.id]);
  const pays = await q<PayRow>(
    `select p.paid_at, p.channel, p.amount, a.amount as allocated, r.number as receipt, p.bank_ref
       from payment_allocation a
       join payment p on p.id = a.payment_id
       join receipt r on r.payment_id = p.id
      where a.invoice_id = $1 order by p.paid_at`, [inv.id]);
  const paid = pays.reduce((s, p) => s + p.allocated, 0);
  const due = inv.total - paid;

  const payload = due > 0 ? billPaymentPayload({ billerId: entity.biller_id, ref1: inv.ref1, ref2: inv.ref2, amountSatang: due }) : null;
  const svg = payload ? await QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;

  return (
    <>
      <p className="small noprint"><Link href={user.role === 'parent' ? '/my' : '/invoices'}>← {user.role === 'parent' ? 'My family' : 'All invoices'}</Link></p>
      <div className="panel">
        <div className="invoice-head">
          <div>
            <h1>Invoice {inv.number} {inv.kind === 'club' && <span className="pill warn">clubs</span>}</h1>
            <p className="sub">{entity.name_en} · {entity.name_th} · Tax ID {entity.tax_id}</p>
            <dl className="kv">
              <dt>Child</dt><dd>{inv.child} ({inv.child_code}) · {inv.class}</dd>
              <dt>Family</dt><dd>{inv.family}</dd>
              <dt>Term</dt><dd>{inv.term}</dd>
              <dt>Issued</dt><dd>{inv.issue_date}</dd>
              <dt>Due</dt><dd>{inv.due_date}</dd>
              <dt>Status</dt><dd><StatusPill status={inv.status} overdue={inv.due_date < today && due > 0} /></dd>
            </dl>
          </div>
          {svg && payload ? (
            <div className="qr">
              <div dangerouslySetInnerHTML={{ __html: svg }} />
              <div><strong>Pay THB {fmt(due)}</strong></div>
              <div className="small muted">Ref1 {inv.ref1} · Ref2 {inv.ref2}</div>
              <div className="payload">{payload}</div>
              <form action={payInvoiceByQr} style={{ marginTop: 10 }}>
                <input type="hidden" name="invoiceId" value={inv.id} />
                <button className="btn small">Simulate the parent paying by QR</button>
              </form>
            </div>
          ) : (
            <div className="qr"><span className="pill good">Paid in full</span></div>
          )}
        </div>
      </div>

      <div className="panel scroll">
        <h2>Lines</h2>
        <table>
          <thead><tr><th>Item</th><th className="num">Full price</th><th className="num">Charged</th><th className="num">Discount</th><th className="num">Net (THB)</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.description}{l.discount_reason && <span className="muted small"> · {l.discount_reason}</span>}</td>
                <td className="num">{l.kind !== 'subsidy' ? fmt(l.unit_price) : ''}</td>
                <td className="num">{fmt(l.gross)}</td>
                <td className="num">{l.discount ? fmt(-l.discount) : ''}</td>
                <td className="num">{fmt(l.net)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={4}>Total payable by parent</td><td className="num">{fmt(inv.total)}</td></tr>
          </tfoot>
        </table>
      </div>

      <div className="panel scroll">
        <h2>Payments and receipts</h2>
        {pays.length === 0 ? <p className="muted">No payment yet.</p> : (
          <table>
            <thead><tr><th>Paid at</th><th>Channel</th><th>Bank reference</th><th>Receipt</th><th className="num">Payment</th><th className="num">To this invoice</th></tr></thead>
            <tbody>
              {pays.map((p, i) => (
                <tr key={i}>
                  <td>{p.paid_at}</td>
                  <td>{p.channel === 'bill_payment' ? 'QR bill payment' : 'Transfer'}</td>
                  <td className="muted small">{p.bank_ref ?? 'none'}</td>
                  <td>{p.receipt}</td>
                  <td className="num">{fmt(p.amount)}</td>
                  <td className="num">{fmt(p.allocated)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={5}>Outstanding</td><td className="num">{fmt(due)}</td></tr></tfoot>
          </table>
        )}
      </div>
    </>
  );
}
