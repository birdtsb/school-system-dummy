import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { payInvoiceByQr } from '../../actions';
import { counterPaymentAction, requestCreditNoteAction, requestPlanAction } from '../../finance-actions';
import { StatusPill } from '@/components/StatusPill';
import { can } from '@/lib/apps';
import { guard } from '@/lib/auth';
import { CHANNEL_LABEL } from '@/lib/collection';
import { currentEntity, demoToday } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { amountToAsk, planSchedule } from '@/lib/finance';
import { addMonths } from '@/lib/finance-rules';
import { fmt } from '@/lib/money';
import { rulesFor } from '@/lib/settings';
import { billPaymentPayload } from '@/lib/thaiqr';

export const dynamic = 'force-dynamic';

type Inv = {
  id: number; number: string; issue_date: string; due_date: string; status: string; ref1: string; ref2: string; total: number; family_id: number; kind: string;
  child: string; child_code: string; class: string | null; family: string; term: string;
};
type LineRow = { id: number; description: string; unit_price: number; gross: number; discount: number; discount_reason: string | null; net: number; kind: string; credited: number };
type PayRow = { paid_at: string; channel: string; amount: number; allocated: number; receipt: string | null; receipt_id: number | null; bank_ref: string | null; reference: string | null; recorded_by: string | null };
type Cn = { id: number; number: string; issue_date: string; reason: string; total: number };

export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('invoice_view');
  const { id } = await params;
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const inv = await one<Inv>(
    `select i.*, c.name as child, c.code as child_code, cy.class_name as class, f.name as family, y.name || ' ' || t.name as term
       from invoice i
       join child c on c.id = i.child_id
       join family f on f.id = i.family_id
       join term t on t.id = i.term_id
       join academic_year y on y.id = t.year_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = t.year_id
      where i.id = $1 and i.entity_id = $2`, [Number(id), entity.id]);
  if (!inv) notFound();
  if (user.role === 'parent' && inv.family_id !== user.family_id) notFound();

  const lines = await q<LineRow>(
    `select l.*, coalesce((select sum(c.amount) from credit_note_line c where c.invoice_line_id = l.id), 0)::bigint as credited
       from invoice_line l where l.invoice_id = $1 order by l.id`, [inv.id]);
  const pays = await q<PayRow>(
    `select p.paid_at, p.channel, p.amount, a.amount as allocated, r.number as receipt, r.id as receipt_id, p.bank_ref, p.reference, p.recorded_by
       from payment_allocation a
       join payment p on p.id = a.payment_id
       left join receipt r on r.payment_id = p.id
      where a.invoice_id = $1 order by p.id`, [inv.id]);
  const notes = await q<Cn>('select id, number, issue_date, reason, total from credit_note where invoice_id = $1 order by id', [inv.id]);
  const waiting = await q<{ title: string; requested_by: string }>(
    "select title, requested_by from approval_request where invoice_id = $1 and status = 'pending' order by id", [inv.id]);
  const plan = await planSchedule(await getDb(), inv.id, today);

  const settled = pays.reduce((s, p) => s + p.allocated, 0);
  const due = inv.total - settled;
  const credited = notes.reduce((s, n) => s + n.total, 0);
  const activePlan = plan && due > 0 ? plan : null;
  const next = activePlan?.rows.find((r) => r.state !== 'paid');
  // With a plan, the QR asks for the next instalment; without one, for everything outstanding.
  const ask = await amountToAsk(await getDb(), inv.id, today);
  const overdue = activePlan ? activePlan.rows.some((r) => r.state === 'overdue') : inv.due_date < today && due > 0;

  const payload = ask > 0 ? billPaymentPayload({ billerId: entity.biller_id, ref1: inv.ref1, ref2: inv.ref2, amountSatang: ask }) : null;
  const svg = payload ? await QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;
  const staff = can(user.role, 'billing');
  const rules = await rulesFor(await getDb(), entity.id);

  return (
    <>
      <p className="small noprint">
        <Link href={user.role === 'parent' ? '/my' : '/invoices'}>← {user.role === 'parent' ? 'My family' : 'All invoices'}</Link>
        {staff && <> · <Link href={`/families/${inv.family_id}`}>Family account</Link></>}
        {' '}· <Link href={`/print/invoice/${inv.id}`}>Print invoice (PDF)</Link>
      </p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}
      {waiting.map((w, i) => <div className="panel" key={i}><span className="pill warn">waiting for approval</span> {w.title} · asked by {w.requested_by}</div>)}

      <div className="panel">
        <div className="invoice-head">
          <div>
            <h1>Invoice {inv.number} {inv.kind !== 'term' && <span className="pill warn">{inv.kind === 'club' ? 'programmes' : 'shop'}</span>}</h1>
            <p className="sub">{entity.name_en} · {entity.name_th} · Tax ID {entity.tax_id}</p>
            <dl className="kv">
              <dt>Child</dt><dd>{inv.child} ({inv.child_code}) · {inv.class ?? 'not a student'}</dd>
              <dt>Family</dt><dd>{inv.family}</dd>
              <dt>Term</dt><dd>{inv.term}</dd>
              <dt>Issued</dt><dd>{inv.issue_date}</dd>
              <dt>Due</dt><dd>{activePlan ? 'by instalment plan, see below' : inv.due_date}</dd>
              <dt>Status</dt><dd><StatusPill status={inv.status} overdue={overdue} /> {activePlan && <span className="pill info">instalment plan</span>}</dd>
            </dl>
          </div>
          {svg && payload ? (
            <div className="qr">
              <div dangerouslySetInnerHTML={{ __html: svg }} />
              <div><strong>Pay THB {fmt(ask)}</strong></div>
              {next && <div className="small muted">instalment {next.seq} of {activePlan!.rows.length}, due {next.due_date} · THB {fmt(due)} in all</div>}
              <div className="small muted">Ref1 {inv.ref1} · Ref2 {inv.ref2}</div>
              <div className="payload">{payload}</div>
              <form action={payInvoiceByQr} style={{ marginTop: 10 }} className="noprint">
                <input type="hidden" name="invoiceId" value={inv.id} />
                <button className="btn small">Simulate the parent paying by QR</button>
              </form>
            </div>
          ) : (
            <div className="qr"><span className="pill good">Nothing left to pay</span></div>
          )}
        </div>
      </div>

      <div className="panel scroll">
        <h2>Lines</h2>
        <table>
          <thead><tr><th>Item</th><th className="num">Full price</th><th className="num">Charged</th><th className="num">Discount</th><th className="num">Net (THB)</th>{credited > 0 && <th className="num">Credited</th>}</tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>{l.description}{l.discount_reason && <span className="muted small"> · {l.discount_reason}</span>}</td>
                <td className="num">{l.kind !== 'subsidy' ? fmt(l.unit_price) : ''}</td>
                <td className="num">{fmt(l.gross)}</td>
                <td className="num">{l.discount ? fmt(-l.discount) : ''}</td>
                <td className="num">{fmt(l.net)}</td>
                {credited > 0 && <td className="num">{l.credited ? fmt(-l.credited) : ''}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={4}>Invoice total</td><td className="num">{fmt(inv.total)}</td>{credited > 0 && <td className="num">{fmt(-credited)}</td>}</tr>
            {credited > 0 && <tr><td colSpan={4}>After credit notes</td><td className="num">{fmt(inv.total - credited)}</td><td /></tr>}
          </tfoot>
        </table>
      </div>

      {notes.length > 0 && (
        <div className="panel scroll">
          <h2>Credit notes</h2>
          <table>
            <thead><tr><th>Number</th><th>Issued</th><th>Reason</th><th className="num">Amount (THB)</th></tr></thead>
            <tbody>{notes.map((n) => <tr key={n.number}><td>{staff ? <Link href={`/print/credit-note/${n.id}`}>{n.number}</Link> : n.number}</td><td>{n.issue_date}</td><td className="muted">{n.reason}</td><td className="num">{fmt(n.total)}</td></tr>)}</tbody>
          </table>
        </div>
      )}

      {plan && (
        <div className="panel scroll">
          <h2>Instalment plan</h2>
          <p className="muted small" style={{ marginTop: 0 }}>Reason: {plan.reason}</p>
          <table>
            <thead><tr><th>Instalment</th><th>Due</th><th className="num">Amount</th><th className="num">Paid</th><th>Status</th></tr></thead>
            <tbody>
              {plan.rows.map((r) => (
                <tr key={r.seq}>
                  <td>{r.seq} of {plan.rows.length}</td><td>{r.due_date}</td><td className="num">{fmt(r.amount)}</td><td className="num">{r.paid ? fmt(r.paid) : ''}</td>
                  <td><span className={`pill ${r.state === 'paid' ? 'good' : r.state === 'overdue' ? 'bad' : r.state === 'part' ? 'warn' : 'info'}`}>{r.state === 'part' ? 'part paid' : r.state === 'due' ? 'not yet due' : r.state}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel scroll">
        <h2>Payments and receipts</h2>
        {pays.length === 0 ? <p className="muted">No payment yet.</p> : (
          <table>
            <thead><tr><th>Date</th><th>How</th><th>Reference</th><th>Receipt</th><th className="num">Amount</th><th className="num">To this invoice</th></tr></thead>
            <tbody>
              {pays.map((p, i) => (
                <tr key={i}>
                  <td>{p.channel === 'credit_note' || p.channel === 'family_credit' ? p.paid_at.slice(0, 10) : p.paid_at.slice(0, 16)}</td>
                  <td>{CHANNEL_LABEL[p.channel] ?? p.channel}{p.recorded_by && <span className="muted small"> · {p.recorded_by}</span>}</td>
                  <td className="muted small">{p.bank_ref ?? p.reference ?? ''}</td>
                  <td>{p.receipt_id ? <Link href={`/print/receipt/${p.receipt_id}`}>{p.receipt}</Link> : <span className="muted">credit note, no receipt</span>}</td>
                  <td className="num">{fmt(p.amount)}</td>
                  <td className="num">{fmt(p.allocated)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={5}>Outstanding</td><td className="num">{fmt(due)}</td></tr></tfoot>
          </table>
        )}
      </div>

      {staff && (
        <div className="grid2 noprint">
          {due > 0 && (
            <div className="panel">
              <h2>Take a payment at the counter</h2>
              <form action={counterPaymentAction}>
                <input type="hidden" name="invoiceId" value={inv.id} />
                <div className="row" style={{ marginBottom: 8 }}>
                  <input type="text" name="amount" className="date" style={{ width: 120 }} defaultValue={(ask / 100).toFixed(2)} aria-label="Amount in THB" />
                  <select name="channel" className="pick"><option value="cash">Cash</option><option value="card">Card</option></select>
                  <input type="text" name="reference" className="reason" placeholder="Card slip number" />
                </div>
                <button className="btn">Record and issue receipt</button>
              </form>
              <p className="muted small" style={{ marginBottom: 0 }}>Anything over the amount owed becomes family credit. The money is matched to the bank when it is deposited.</p>
            </div>
          )}
          {due > 0 && !plan && (
            <div className="panel">
              <h2>Ask for an instalment plan</h2>
              <form action={requestPlanAction}>
                <input type="hidden" name="invoiceId" value={inv.id} />
                <div className="row" style={{ marginBottom: 8 }}>
                  <select name="count" className="pick" defaultValue={Math.min(3, rules.maxInstalments)}>{Array.from({ length: rules.maxInstalments - 1 }, (_, k) => k + 2).map((n) => <option key={n} value={n}>{n} monthly instalments</option>)}</select>
                  <input type="date" name="firstDue" className="date" defaultValue={inv.due_date > today ? inv.due_date : addMonths(today, 0)} required title="First instalment due" />
                </div>
                <div className="row">
                  <input type="text" name="reason" className="reason" placeholder="Reason, e.g. loss of income" required />
                  <button className="btn ghost">Send for approval</button>
                </div>
              </form>
              <p className="muted small" style={{ marginBottom: 0 }}>For families in financial difficulty. A director approves. THB {fmt(due)} would be split equally, rounded to THB 100.</p>
            </div>
          )}
          <div className="panel">
            <h2>Ask for a credit note</h2>
            <form action={requestCreditNoteAction}>
              <input type="hidden" name="invoiceId" value={inv.id} />
              {lines.filter((l) => l.net - l.credited > 0).map((l) => (
                <div className="row" key={l.id} style={{ marginBottom: 6 }}>
                  <input type="text" name={`cn_${l.id}`} className="date" style={{ width: 110 }} placeholder="0.00" aria-label={`Credit for ${l.description}`} />
                  <span>{l.description} <span className="muted small">up to {fmt(l.net - l.credited)}</span></span>
                </div>
              ))}
              <div className="row" style={{ marginTop: 8 }}>
                <input type="text" name="reason" className="reason" placeholder="Reason for the credit" required />
                <button className="btn ghost">Send for approval</button>
              </div>
            </form>
            <p className="muted small" style={{ marginBottom: 0 }}>The invoice is never edited. If the family has already paid, the credit becomes family credit they can use or have refunded.</p>
          </div>
        </div>
      )}
    </>
  );
}
