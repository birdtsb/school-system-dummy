import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { DocSheet, longDate, Sign, Terms, Words } from '@/components/Doc';
import { PrintButton } from '@/components/PrintButton';
import { canSeeEntity, guard, type User } from '@/lib/auth';
import { CHANNEL_LABEL } from '@/lib/collection';
import { demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { billingNoteDoc, creditNoteDoc, grnDoc, invoiceDoc, receiptDoc, schoolOf, type InvoiceDoc, type School } from '@/lib/documents';
import { amountToAsk } from '@/lib/finance';
import { fmt } from '@/lib/money';
import { rulesFor, type Rules } from '@/lib/settings';
import { billPaymentPayload } from '@/lib/thaiqr';

export const dynamic = 'force-dynamic';

const KIND: Record<string, string> = { term: 'Tuition and fees', club: 'Programmes', shop: 'Shop' };

async function InvoiceSheet({ inv, school, rules, today, breakAfter }: { inv: InvoiceDoc; school: School; rules: Rules; today: string; breakAfter?: boolean }) {
  const due = inv.total - inv.paid;
  const ask = due > 0 ? await amountToAsk(await getDb(), inv.id, today) : 0;
  const svg = ask > 0 ? await QRCode.toString(billPaymentPayload({ billerId: school.biller_id, ref1: inv.ref1, ref2: inv.ref2, amountSatang: ask }), { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) : null;
  const received = inv.paid - inv.credited;
  return (
    <DocSheet school={school} th="ใบแจ้งหนี้" en="Invoice" number={inv.number} breakAfter={breakAfter}>
      <div className="doc-meta">
        <dl>
          <dt>Bill to</dt><dd><strong>{inv.family}</strong> ({inv.family_code})</dd>
          <dt>Student</dt><dd>{inv.child} · {inv.child_code}{inv.class_name ? ` · ${inv.class_name}` : ''}</dd>
          {inv.address && <><dt>Address</dt><dd>{inv.address}</dd></>}
        </dl>
        <dl>
          <dt>For</dt><dd>{KIND[inv.kind]} · {inv.term}</dd>
          <dt>Issued</dt><dd>{longDate(inv.issue_date)}</dd>
          <dt>Pay by</dt><dd><strong>{longDate(inv.due_date)}</strong></dd>
        </dl>
      </div>
      <table>
        <thead><tr><th>Item</th><th className="num">Charged</th><th className="num">Discount</th><th className="num">Amount (THB)</th></tr></thead>
        <tbody>
          {inv.lines.map((l, i) => (
            <tr key={i}><td>{l.description}{l.discount_reason && <span className="muted small"> · {l.discount_reason}</span>}</td><td className="num">{fmt(l.gross)}</td><td className="num">{l.discount ? fmt(-l.discount) : ''}</td><td className="num">{fmt(l.net)}</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={3}>Total</td><td className="num">{fmt(inv.total)}</td></tr>
          {inv.credited > 0 && <tr><td colSpan={3}>Less credit notes</td><td className="num">{fmt(-inv.credited)}</td></tr>}
          {received > 0 && <tr><td colSpan={3}>Less received</td><td className="num">{fmt(-received)}</td></tr>}
          {inv.paid > 0 && <tr><td colSpan={3}>Balance to pay</td><td className="num">{fmt(due)}</td></tr>}
        </tfoot>
      </table>
      <Words label="จำนวนเงิน / Amount to pay" satang={Math.max(due, 0)} />
      <div className="doc-foot">
        <Terms title="Terms" text={rules.invoiceTerms} />
        {svg ? (
          <div className="doc-qr" style={{ textAlign: 'center' }}>
            <div dangerouslySetInnerHTML={{ __html: svg }} />
            <div><strong>Scan to pay THB {fmt(ask)}</strong></div>
            <div className="small muted">Ref1 {inv.ref1} · Ref2 {inv.ref2}</div>
          </div>
        ) : <div><span className="doc-stamp">PAID</span></div>}
      </div>
    </DocSheet>
  );
}

function denyParent(user: User, familyId: number) {
  if (user.role === 'parent' && user.family_id !== familyId) notFound();
}

export default async function PrintPage({ params, searchParams }: { params: Promise<{ kind: string; id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const { kind, id } = await params;
  const { msg } = await searchParams;
  const docId = Number(id);
  const today = await demoToday();
  let back = { href: '/', label: 'Home' };
  let body: React.ReactNode = null;

  if (kind === 'invoice') {
    const user = await guard('invoice_view');
    const inv = await invoiceDoc(docId);
    if (!inv || !canSeeEntity(user, inv.entity_id)) notFound();
    denyParent(user, inv.family_id);
    const school = await schoolOf(inv.entity_id);
    back = { href: `/invoices/${inv.id}`, label: `Invoice ${inv.number}` };
    body = <InvoiceSheet inv={inv} school={school} rules={await rulesFor(await getDb(), inv.entity_id)} today={today} />;
  } else if (kind === 'run') {
    const user = await guard('billing');
    const run = (await q<{ id: number; entity_id: number; scope: string; run_at: string }>('select id, entity_id, scope, run_at from billing_run where id = $1', [docId]))[0];
    if (!run || !canSeeEntity(user, run.entity_id)) notFound();
    const school = await schoolOf(run.entity_id);
    const rules = await rulesFor(await getDb(), run.entity_id);
    const ids = await q<{ id: number }>('select id from invoice where billing_run_id = $1 order by number', [run.id]);
    const docs = [];
    for (const r of ids) { const d = await invoiceDoc(r.id); if (d) docs.push(d); }
    back = { href: '/billing?tab=issue', label: `Bundle of ${docs.length} invoices: ${run.scope}` };
    body = <>{docs.map((d, i) => <InvoiceSheet key={d.id} inv={d} school={school} rules={rules} today={today} breakAfter={i < docs.length - 1} />)}</>;
  } else if (kind === 'receipt') {
    const user = await guard('invoice_view');
    const r = await receiptDoc(docId);
    if (!r || !canSeeEntity(user, r.entity_id)) notFound();
    denyParent(user, r.family_id);
    const school = await schoolOf(r.entity_id);
    const rules = await rulesFor(await getDb(), r.entity_id);
    const first = r.invoices[0];
    const applied = r.invoices.reduce((s, x) => s + x.applied, 0);
    back = first ? { href: `/invoices/${first.invoice.id}`, label: `Invoice ${first.invoice.number}` } : { href: `/families/${r.family_id}`, label: 'Family account' };
    body = (
      <DocSheet school={school} th="ใบเสร็จรับเงิน" en="Receipt" number={r.number}>
        <div className="doc-meta">
          <dl>
            <dt>Received from</dt><dd><strong>{r.family}</strong> ({r.family_code})</dd>
            {first && <><dt>Student</dt><dd>{first.invoice.child} · {first.invoice.child_code}{first.invoice.class_name ? ` · ${first.invoice.class_name}` : ''}</dd></>}
            {r.address && <><dt>Address</dt><dd>{r.address}</dd></>}
          </dl>
          <dl>
            <dt>Date</dt><dd>{longDate(r.issued_at)}</dd>
            <dt>Paid by</dt><dd>{CHANNEL_LABEL[r.channel] ?? r.channel}</dd>
            {(r.bank_ref || r.reference) && <><dt>Reference</dt><dd>{r.bank_ref ?? r.reference}</dd></>}
          </dl>
        </div>
        {r.kind === 'credit' && (
          <p style={{ margin: '0 0 12px' }}><strong>Paid from family credit.</strong> No new money was received with this receipt: the amount was received earlier and held as credit for the family.</p>
        )}
        {r.invoices.map(({ invoice, applied: a, balance_after }) => (
          <table key={invoice.id} style={{ marginBottom: 12 }}>
            <thead><tr><th>For invoice {invoice.number} · {KIND[invoice.kind]} · {invoice.term}</th><th className="num">Amount (THB)</th></tr></thead>
            <tbody>
              {invoice.lines.map((l, i) => <tr key={i}><td>{l.description}{l.discount_reason && <span className="muted small"> · {l.discount_reason}</span>}</td><td className="num">{fmt(l.net)}</td></tr>)}
            </tbody>
            <tfoot>
              <tr><td>Invoice total</td><td className="num">{fmt(invoice.total)}</td></tr>
              <tr><td>{r.kind === 'credit' ? 'Settled from credit with this receipt' : 'Received with this receipt'}</td><td className="num">{fmt(a)}</td></tr>
              <tr><td>Balance still to pay on this invoice</td><td className="num">{fmt(Math.max(balance_after, 0))}</td></tr>
            </tfoot>
          </table>
        ))}
        {r.to_credit > 0 && <p style={{ margin: '0 0 8px' }}>THB {fmt(r.to_credit)} of this payment is more than was owed and is held as credit for the family&apos;s next invoice.</p>}
        <Words label="รับเงินไว้ / Received" satang={r.kind === 'credit' ? applied : r.amount} />
        <div className="doc-foot">
          <div>
            <Terms title="Note" text={rules.receiptNote} />
            {r.invoices.length > 0 && r.invoices.every((x) => x.balance_after <= 0) && <div style={{ marginTop: 14 }}><span className="doc-stamp">PAID IN FULL</span></div>}
          </div>
          <Sign label={`ผู้รับเงิน / Received by · ${rules.signatory}`} name={r.recorded_by} />
        </div>
      </DocSheet>
    );
  } else if (kind === 'billing-note') {
    const user = await guard('billing');
    const b = await billingNoteDoc(docId);
    if (!b || !canSeeEntity(user, b.entity_id)) notFound();
    const school = await schoolOf(b.entity_id);
    const rules = await rulesFor(await getDb(), b.entity_id);
    const fam = (await q<{ id: number }>('select family_id as id from billing_note where id = $1', [b.id]))[0];
    back = { href: `/families/${fam.id}?tab=invoices`, label: 'Family account' };
    body = (
      <DocSheet school={school} th="ใบวางบิล" en="Billing note" number={b.number}>
        <div className="doc-meta">
          <dl>
            <dt>Bill to</dt><dd><strong>{b.family}</strong> ({b.family_code})</dd>
            {b.address && <><dt>Address</dt><dd>{b.address}</dd></>}
          </dl>
          <dl>
            <dt>Issued</dt><dd>{longDate(b.issue_date)}</dd>
            <dt>Pay by</dt><dd><strong>{longDate(b.due_date)}</strong></dd>
          </dl>
        </div>
        <table>
          <thead><tr><th>Invoice</th><th>Student</th><th>For</th><th>Due</th><th className="num">Invoice total</th><th className="num">To pay (THB)</th></tr></thead>
          <tbody>
            {b.rows.map((r) => (
              <tr key={r.number}><td>{r.number}</td><td>{r.child}</td><td>{KIND[r.kind]} · {r.term}</td><td>{longDate(r.due_date)}</td><td className="num">{fmt(r.total)}</td><td className="num">{fmt(r.amount)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={5}>Total to pay</td><td className="num">{fmt(b.total)}</td></tr></tfoot>
        </table>
        <Words label="จำนวนเงิน / Amount to pay" satang={b.total} />
        <p className="small" style={{ margin: '10px 0 0' }}>Each invoice has its own QR code. Pay each one by its code so that the payment is matched and receipted automatically.</p>
        <div className="doc-foot">
          <Terms title="Terms" text={rules.invoiceTerms} />
          <Sign label={`ผู้วางบิล / Issued by · ${rules.signatory}`} name={b.created_by} />
        </div>
      </DocSheet>
    );
  } else if (kind === 'grn') {
    const user = await guard('stock');
    const g = await grnDoc(docId);
    if (!g || !canSeeEntity(user, g.entity_id)) notFound();
    const school = await schoolOf(g.entity_id);
    const total = g.lines.reduce((s, l) => s + l.qty * l.unit_cost, 0);
    back = { href: '/stock?tab=receive', label: 'Goods received' };
    body = (
      <DocSheet school={school} th="ใบรับสินค้า" en="Goods received note" number={g.number}>
        <div className="doc-meta">
          <dl>
            <dt>Supplier</dt><dd><strong>{g.supplier}</strong></dd>
            <dt>Their reference</dt><dd>{g.delivery_ref ?? 'none given'}</dd>
          </dl>
          <dl>
            <dt>Received</dt><dd>{longDate(g.received_on)}</dd>
            <dt>Purchase request</dt><dd>{g.pr ? `${g.pr} · ${g.pr_description}` : 'none'}</dd>
          </dl>
        </div>
        <table>
          <thead><tr><th>Code</th><th>Item</th><th>Size</th><th className="num">Quantity</th><th className="num">Unit cost</th><th className="num">Cost (THB)</th></tr></thead>
          <tbody>
            {g.lines.map((l, i) => <tr key={i}><td>{l.sku}</td><td>{l.name}</td><td>{l.size ?? ''}</td><td className="num">{l.qty}</td><td className="num">{l.unit_cost ? fmt(l.unit_cost) : ''}</td><td className="num">{l.unit_cost ? fmt(l.qty * l.unit_cost) : ''}</td></tr>)}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total</td><td className="num">{g.lines.reduce((s, l) => s + l.qty, 0)}</td><td /><td className="num">{total ? fmt(total) : ''}</td></tr></tfoot>
        </table>
        {g.note && <p style={{ margin: '10px 0 0' }}><strong>Note:</strong> {g.note}</p>}
        <div className="doc-foot">
          <Sign label="ผู้ส่งสินค้า / Delivered by" />
          <Sign label="ผู้รับสินค้า / Received by" name={g.received_by} />
          <Sign label="ผู้ตรวจสอบ / Checked by" />
        </div>
      </DocSheet>
    );
  } else if (kind === 'credit-note') {
    const user = await guard('billing');
    const n = await creditNoteDoc(docId);
    if (!n || !canSeeEntity(user, n.entity_id)) notFound();
    const school = await schoolOf(n.entity_id);
    back = { href: `/invoices/${n.invoice_id}`, label: `Invoice ${n.invoice_number}` };
    body = (
      <DocSheet school={school} th="ใบลดหนี้" en="Credit note" number={n.number}>
        <div className="doc-meta">
          <dl>
            <dt>Issued to</dt><dd><strong>{n.family}</strong> ({n.family_code})</dd>
            <dt>Student</dt><dd>{n.child} · {n.child_code}</dd>
          </dl>
          <dl>
            <dt>Date</dt><dd>{longDate(n.issue_date)}</dd>
            <dt>Against invoice</dt><dd><strong>{n.invoice_number}</strong></dd>
          </dl>
        </div>
        <table>
          <thead><tr><th>Item credited</th><th className="num">Amount (THB)</th></tr></thead>
          <tbody>{n.lines.map((l, i) => <tr key={i}><td>{l.description}</td><td className="num">{fmt(l.amount)}</td></tr>)}</tbody>
          <tfoot><tr><td>Total credited</td><td className="num">{fmt(n.total)}</td></tr></tfoot>
        </table>
        <Words label="จำนวนเงิน / Amount credited" satang={n.total} />
        <p style={{ margin: '10px 0 0' }}><strong>Reason:</strong> {n.reason}</p>
        <div className="doc-foot">
          <Sign label="ผู้จัดทำ / Prepared by" name={n.requested_by} />
          <Sign label="ผู้อนุมัติ / Approved by" name={n.approved_by} />
        </div>
      </DocSheet>
    );
  } else {
    notFound();
  }

  return (
    <>
      <div className="row noprint" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <Link href={back.href}>← {back.label}</Link>
        <PrintButton />
      </div>
      {msg && <div className="msg noprint">{msg}</div>}
      {body}
    </>
  );
}
