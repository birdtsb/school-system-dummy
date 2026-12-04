import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  applyCreditAction, billingNoteAction, endDiscountAction, markRefundPaidAction, requestDiscountAction, requestRefundAction, staffChildAction,
} from '../../finance-actions';
import { StatusPill } from '@/components/StatusPill';
import { pickTab, Tabs } from '@/components/Tabs';
import { rulesFor } from '@/lib/settings';
import { guard } from '@/lib/auth';
import { CHANNEL_LABEL } from '@/lib/collection';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Inv = { id: number; number: string; kind: string; child: string; term: string; total: number; settled: number; overdue: number; status: string; plan: boolean };
type Kid = { id: number; name: string; code: string; class_name: string | null; staff_child: boolean; sibling_rank: number };
type Credit = { created_on: string | null; amount: number; note: string | null };
type Ent = { id: number; child: string; kind: string; percent: number | null; amount: number | null; term: string | null; reason: string; status: string };
type Refund = { id: number; amount: number; reason: string; method: string; status: string; approved_on: string; paid_on: string | null; bank_ref: string | null };

export default async function FamilyAccount({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; msg?: string; err?: string }> }) {
  const user = await guard('billing');
  const { id } = await params;
  const { msg, err, tab: tabParam } = await searchParams;
  const tab = pickTab(tabParam, ['invoices', 'credit', 'discounts'] as const);
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const family = await one<{ id: number; name: string; code: string; address: string | null }>('select id, name, code, address from family where id = $1 and entity_id = $2', [Number(id), entity.id]);
  if (!family) notFound();

  const kids = await q<Kid>(
    `select c.id, c.name, c.code, c.staff_child, c.sibling_rank,
            (select cy.class_name from child_year cy where cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active') as class_name
       from child c where c.family_id = $1 order by c.id`, [family.id, year.id]);
  const parents = await q<{ name: string; relationship: string; phone: string }>('select name, relationship, phone from guardian where family_id = $1 order by id', [family.id]);
  const invoices = await q<Inv>(
    `select i.id, i.number, i.kind, c.name as child, y.name || ' ' || t.name as term, i.total, i.status,
            invoice_paid(i.id) as settled, invoice_overdue(i.id, $2::date) as overdue,
            exists (select 1 from instalment_plan p where p.invoice_id = i.id and p.status = 'active') as plan
       from invoice i join child c on c.id = i.child_id join term t on t.id = i.term_id join academic_year y on y.id = t.year_id
      where i.family_id = $1 order by i.id`, [family.id, today]);
  const money = await q<{ channel: string; total: number }>(
    `select p.channel, sum(a.amount)::bigint as total from payment_allocation a join payment p on p.id = a.payment_id join invoice i on i.id = a.invoice_id
      where i.family_id = $1 group by p.channel`, [family.id]);
  const credit = await q<Credit>('select created_on, amount, note from family_credit where family_id = $1 order by id', [family.id]);
  const entitlements = await q<Ent>(
    `select d.id, c.name as child, d.kind, d.percent::float as percent, d.amount, d.reason, d.status,
            (select y.name || ' ' || t.name from term t join academic_year y on y.id = t.year_id where t.id = d.term_id) as term
       from discount_entitlement d join child c on c.id = d.child_id where c.family_id = $1 order by d.id`, [family.id]);
  const refunds = await q<Refund>('select id, amount, reason, method, status, approved_on, paid_on, bank_ref from refund where family_id = $1 order by id', [family.id]);
  const waiting = await q<{ title: string; requested_by: string; needs_role: string }>(
    "select title, requested_by, needs_role from approval_request where family_id = $1 and status = 'pending' order by id", [family.id]);
  const terms = await q<{ id: number; label: string }>("select t.id, y.name || ' ' || t.name as label from term t join academic_year y on y.id = t.year_id order by y.name, t.seq");

  const notes = await q<{ id: number; number: string; issue_date: string; due_date: string; total: number; invoices: number; created_by: string }>(
    `select b.id, b.number, b.issue_date, b.due_date, b.total, b.created_by, (select count(*) from billing_note_invoice x where x.billing_note_id = b.id) as invoices
       from billing_note b where b.family_id = $1 order by b.id desc`, [family.id]);
  const rules = await rulesFor(await getDb(), entity.id);
  const balance = credit.reduce((s, c) => s + c.amount, 0);
  const billed = invoices.reduce((s, i) => s + i.total, 0);
  const by = (pred: (c: string) => boolean) => money.filter((m) => pred(m.channel)).reduce((s, m) => s + m.total, 0);
  const received = by((c) => c !== 'credit_note' && c !== 'family_credit');
  const outstanding = invoices.reduce((s, i) => s + i.total - i.settled, 0);
  const overdue = invoices.reduce((s, i) => s + i.overdue, 0);
  const open = invoices.filter((i) => i.total > i.settled);
  const leader = user.role !== 'finance';

  return (
    <>
      <p className="small"><Link href="/invoices">← Billing</Link> · <Link href="/reports/ar">AR ageing</Link></p>
      <h1>{family.name} <span className="muted small">{family.code}</span></h1>
      <p className="sub">
        Family account · School {entity.code} · {parents.map((p) => `${p.name} (${p.relationship}) ${p.phone}`).join(' · ') || 'no parent recorded'}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}
      {waiting.map((w, i) => <div className="panel" key={i}><span className="pill warn">waiting for approval</span> {w.title} · asked by {w.requested_by}</div>)}

      <div className="cards">
        <div className="card"><div className="k">Invoiced</div><div className="v">{fmt(billed)}</div><div className="n">{invoices.length} invoices</div></div>
        <div className="card"><div className="k">Money received</div><div className="v">{fmt(received)}</div><div className="n">QR, transfer, cash, card</div></div>
        <div className="card"><div className="k">Credit notes</div><div className="v">{fmt(by((c) => c === 'credit_note'))}</div><div className="n">taken off invoices</div></div>
        <div className="card"><div className="k">Outstanding</div><div className="v">{fmt(outstanding)}</div><div className="n">{overdue ? `THB ${fmt(overdue)} overdue` : 'nothing overdue'}</div></div>
        <div className="card"><div className="k">Family credit</div><div className="v">{fmt(balance)}</div><div className="n">theirs to use or have refunded</div></div>
      </div>

      <Tabs base={`/families/${family.id}`} current={tab} tabs={[
        { key: 'invoices', label: 'Invoices and billing notes', count: open.length || null }, { key: 'credit', label: 'Credit and refunds' }, { key: 'discounts', label: 'Children and discounts' },
      ]} />

      {tab === 'invoices' && (<>
      <div className="panel scroll">
        <h2>Invoices</h2>
        {invoices.length === 0 ? <p className="muted">None yet.</p> : (
          <table>
            <thead><tr><th>Invoice</th><th>Child</th><th>For</th><th>Term</th><th className="num">Total</th><th className="num">Settled</th><th className="num">Outstanding</th><th>Status</th><th /></tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td><Link href={`/invoices/${i.id}`}>{i.number}</Link></td><td>{i.child}</td>
                  <td>{i.kind === 'term' ? 'Tuition and fees' : i.kind === 'club' ? 'Programmes' : 'Shop'}</td><td>{i.term}</td>
                  <td className="num">{fmt(i.total)}</td><td className="num">{fmt(i.settled)}</td><td className="num">{fmt(i.total - i.settled)}</td>
                  <td><StatusPill status={i.status} overdue={i.overdue > 0} /> {i.plan && <span className="pill info">plan</span>}</td>
                  <td>
                    {balance > 0 && i.total > i.settled && (
                      <form action={applyCreditAction}>
                        <input type="hidden" name="familyId" value={family.id} /><input type="hidden" name="invoiceId" value={i.id} />
                        <button className="btn small ghost">Use credit</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          Open an invoice to take a counter payment, ask for a credit note or ask for an instalment plan. {open.length} still to pay.
        </p>
      </div>

      <div className="panel scroll">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Billing notes</h2>
          {open.length > 0 && (
            <form action={billingNoteAction}>
              <input type="hidden" name="familyId" value={family.id} />
              <button className="btn small">Issue a billing note for the {open.length} open {open.length === 1 ? 'invoice' : 'invoices'}</button>
            </form>
          )}
        </div>
        {notes.length === 0 ? <p className="muted">None issued. A billing note puts everything the family still owes on one page.</p> : (
          <table style={{ marginTop: 10 }}>
            <thead><tr><th>Note</th><th>Issued</th><th>Pay by</th><th className="num">Invoices</th><th className="num">Total (THB)</th><th>By</th></tr></thead>
            <tbody>
              {notes.map((n) => (
                <tr key={n.id}><td><Link href={`/print/billing-note/${n.id}`}>{n.number}</Link></td><td>{n.issue_date}</td><td>{n.due_date}</td><td className="num">{n.invoices}</td><td className="num">{fmt(n.total)}</td><td className="muted">{n.created_by}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {money.length > 0 && (
        <div className="panel scroll">
          <h2>How invoices were settled</h2>
          <table>
            <thead><tr><th>Channel</th><th className="num">THB</th></tr></thead>
            <tbody>{money.map((m) => <tr key={m.channel}><td>{CHANNEL_LABEL[m.channel] ?? m.channel}</td><td className="num">{fmt(m.total)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      </>)}

      {tab === 'credit' && (
      <div className="grid2">
        <div className="panel scroll">
          <h2>Family credit</h2>
          {credit.length === 0 ? <p className="muted">No credit. It arises from an overpayment or from a credit note on an invoice already paid.</p> : (
            <table>
              <thead><tr><th>Date</th><th>What</th><th className="num">THB</th></tr></thead>
              <tbody>{credit.map((c, i) => <tr key={i}><td>{c.created_on ?? ''}</td><td>{c.note ?? 'Overpayment'}</td><td className="num">{c.amount > 0 ? '+' : ''}{fmt(c.amount)}</td></tr>)}</tbody>
              <tfoot><tr><td colSpan={2}>Balance</td><td className="num">{fmt(balance)}</td></tr></tfoot>
            </table>
          )}
          {balance > 0 && (
            <form action={requestRefundAction} style={{ marginTop: 12 }}>
              <input type="hidden" name="familyId" value={family.id} />
              <div className="row" style={{ marginBottom: 8 }}>
                <input type="text" name="amount" className="date" style={{ width: 120 }} defaultValue={(balance / 100).toFixed(2)} aria-label="Refund amount in THB" />
                <select name="method" className="pick"><option value="transfer">Bank transfer</option><option value="cash">Cash</option></select>
              </div>
              <div className="row">
                <input type="text" name="reason" className="reason" placeholder="Reason for the refund" required />
                <button className="btn ghost">Ask for a refund</button>
              </div>
            </form>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>Credit is used automatically on the family&apos;s next invoice. A refund needs a director&apos;s approval.</p>
        </div>

        <div className="panel scroll">
          <h2>Refunds</h2>
          {refunds.length === 0 ? <p className="muted">None.</p> : (
            <table>
              <thead><tr><th>Approved</th><th className="num">THB</th><th>How</th><th>Status</th><th /></tr></thead>
              <tbody>
                {refunds.map((r) => (
                  <tr key={r.id}>
                    <td>{r.approved_on}<div className="muted small">{r.reason}</div></td><td className="num">{fmt(r.amount)}</td><td>{r.method}</td>
                    <td>{r.status === 'paid' ? <span className="pill good">paid {r.paid_on}{r.bank_ref ? ` · ${r.bank_ref}` : ''}</span> : <span className="pill warn">to pay</span>}</td>
                    <td>
                      {r.status === 'approved' && (
                        <form action={markRefundPaidAction} className="row">
                          <input type="hidden" name="familyId" value={family.id} /><input type="hidden" name="refundId" value={r.id} />
                          <input type="text" name="bankRef" className="date" style={{ width: 130 }} placeholder="Bank reference" />
                          <button className="btn small">Mark paid</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      )}

      {tab === 'discounts' && (
      <div className="panel scroll">
        <h2>Children and discounts</h2>
        <table>
          <thead><tr><th>Child</th><th>Class</th><th>Rule-based discounts</th><th>Staff child</th></tr></thead>
          <tbody>
            {kids.map((k) => (
              <tr key={k.id}>
                <td><Link href={`/children/${k.id}`}>{k.name}</Link> <span className="muted small">{k.code}</span></td><td>{k.class_name ?? 'not enrolled'}</td>
                <td>
                  {k.sibling_rank > 1 && <span className="pill good">sibling {rules.siblingDiscountPct}%</span>} {k.staff_child && <span className="pill good">staff child {rules.staffChildDiscountPct}%</span>}
                  {k.sibling_rank === 1 && !k.staff_child && <span className="muted">none</span>}
                </td>
                <td>
                  {leader ? (
                    <form action={staffChildAction} className="row">
                      <input type="hidden" name="familyId" value={family.id} /><input type="hidden" name="childId" value={k.id} />
                      <label className="row" style={{ gap: 6 }}><input type="checkbox" name="value" defaultChecked={k.staff_child} /> child of a staff member</label>
                      <button className="btn small ghost">Save</button>
                    </form>
                  ) : <span className="muted">{k.staff_child ? 'yes' : 'no'} · set by a director</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {entitlements.length > 0 && (
          <table style={{ marginTop: 14 }}>
            <thead><tr><th>Approved discount</th><th>Child</th><th>Size</th><th>Applies to</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>
              {entitlements.map((d) => (
                <tr key={d.id}>
                  <td>{d.kind}</td><td>{d.child}</td><td>{d.percent ? `${d.percent}% of tuition` : `THB ${fmt(d.amount ?? 0)} a term`}</td>
                  <td>{d.term ?? 'every term'}</td><td className="muted">{d.reason}</td>
                  <td><span className={`pill ${d.status === 'active' ? 'good' : ''}`}>{d.status}</span></td>
                  <td>
                    {d.status === 'active' && leader && (
                      <form action={endDiscountAction}><input type="hidden" name="familyId" value={family.id} /><input type="hidden" name="entitlementId" value={d.id} /><button className="btn small ghost">End</button></form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <details style={{ marginTop: 14 }}>
          <summary><strong>Ask for a discount</strong> <span className="muted small">· scholarship, hardship support or another agreed reduction on tuition</span></summary>
          <form action={requestDiscountAction} className="form" style={{ marginTop: 12 }}>
            <input type="hidden" name="familyId" value={family.id} />
            <div className="fields">
              <label>Child<select name="childId">{kids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
              <label>Type<select name="kind"><option value="scholarship">Scholarship</option><option value="hardship">Hardship support</option><option value="other">Other</option></select></label>
              <label>Percent of tuition<input type="text" name="percent" placeholder="e.g. 10" /></label>
              <label>or fixed THB per term<input type="text" name="amount" placeholder="e.g. 5000" /></label>
              <label>Applies to
                <select name="termId" defaultValue="">
                  <option value="">Every term from now on</option>
                  {terms.map((t) => <option key={t.id} value={t.id}>{t.label} only</option>)}
                </select>
              </label>
            </div>
            <label>Reason<input type="text" name="reason" required /></label>
            <div><button className="btn">Send for approval</button></div>
          </form>
          <p className="muted small">Finance can approve up to {rules.financeDiscountPct}% of tuition; anything larger, or a fixed sum, goes to a director. If that term&apos;s invoice is already issued, approval produces a credit note.</p>
        </details>
      </div>

      )}
    </>
  );
}
