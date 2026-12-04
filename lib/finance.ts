// Money decisions that need a second person, and what happens when they are approved:
// credit notes, refunds, discounts, instalment plans. Also counter payments and banking them.

import type { Role } from './apps';
import { familyCreditBalance, log, nextNumber, outstanding, postPayment, refreshInvoiceStatus } from './collection';
import { getDb, type Queryable } from './db';
import { canDecide, requiredRole, splitInstalments, type ApprovalKind, type NeedsRole } from './finance-rules';
import { fmt, roundTo } from './money';
import { rulesFor } from './settings';

export type Person = { id: number; name: string; role: Role };

// ------------------------------------------------------------------- approvals

type NewApproval = {
  entityId: number; kind: ApprovalKind; title: string; amount: number; familyId?: number | null; invoiceId?: number | null;
  payload: unknown; reason: string; needs: NeedsRole;
};

export async function createApproval(tx: Queryable, a: NewApproval, who: Person, now: string): Promise<number> {
  const id = (await tx.query<{ id: number }>(
    `insert into approval_request (entity_id, kind, title, amount, family_id, invoice_id, payload, reason, needs_role, requested_by_id, requested_by, requested_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [a.entityId, a.kind, a.title, a.amount, a.familyId ?? null, a.invoiceId ?? null, JSON.stringify(a.payload), a.reason.trim(), a.needs, who.id, who.name, now])).rows[0].id;
  await log(tx, 'approval_requested', `${a.kind} ${id}`, a.title, a.entityId);
  return id;
}

type ApprovalRow = {
  id: number; entity_id: number; kind: ApprovalKind; title: string; amount: number; family_id: number | null; invoice_id: number | null;
  payload: Record<string, unknown>; reason: string; needs_role: NeedsRole; requested_by_id: number | null; status: string;
};

/** Approve or reject. Approval carries out the request there and then; if that fails, nothing is decided. */
export async function decideApproval(approvalId: number, approve: boolean, note: string, who: Person, visibleEntity: number | null, today: string, now: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const a = (await tx.query<ApprovalRow>('select * from approval_request where id = $1', [approvalId])).rows[0];
    if (!a || a.status !== 'pending') return 'That request is no longer waiting for a decision.';
    if (visibleEntity !== null && a.entity_id !== visibleEntity) return 'That request belongs to the other school.';
    if (a.requested_by_id === who.id) return 'You cannot decide your own request.';
    if (!canDecide(who.role, a.needs_role, false)) return `This needs a ${a.needs_role} to decide.`;
    if (!approve && !note.trim()) return 'Give a reason when rejecting.';
    if (approve) {
      const problem = await carryOut(tx, a, today);
      if (problem) return `Cannot approve: ${problem}`;
    } else if (a.kind === 'purchase_request') {
      await tx.query("update purchase_request set status = 'rejected' where approval_id = $1", [a.id]);
    }
    await tx.query('update approval_request set status = $2, decided_by = $3, decided_at = $4, decision_note = $5 where id = $1',
      [a.id, approve ? 'approved' : 'rejected', who.name, now, note.trim() || null]);
    await log(tx, approve ? 'approval_approved' : 'approval_rejected', `${a.kind} ${a.id}`, a.title, a.entity_id);
    return null;
  });
}

async function carryOut(tx: Queryable, a: ApprovalRow, today: string): Promise<string | null> {
  const p = a.payload;
  switch (a.kind) {
    case 'credit_note': return issueCreditNote(tx, a.entity_id, a.invoice_id!, p.lines as CreditLine[], a.reason, today, a.id);
    case 'refund': return approveRefund(tx, a.entity_id, a.family_id!, a.amount, p.method as string, a.reason, today, a.id);
    case 'discount': return grantDiscount(tx, a.entity_id, p as DiscountPayload, a.reason, today, a.id);
    case 'instalment_plan': return startPlan(tx, a.entity_id, a.invoice_id!, p.count as number, p.firstDue as string, a.reason, today, a.id);
    case 'purchase_request':
      await tx.query("update purchase_request set status = 'approved' where approval_id = $1", [a.id]);
      return null;
  }
}

// ----------------------------------------------------------------- credit notes

export type CreditLine = { invoiceLineId: number; amount: number };
type InvLine = { id: number; description: string; net: number; credited: number };

async function creditableLines(tx: Queryable, invoiceId: number): Promise<InvLine[]> {
  return (await tx.query<InvLine>(
    `select l.id, l.description, l.net,
            coalesce((select sum(c.amount) from credit_note_line c where c.invoice_line_id = l.id), 0)::bigint as credited
       from invoice_line l where l.invoice_id = $1 and l.net > 0 order by l.id`, [invoiceId])).rows;
}

async function checkCreditLines(tx: Queryable, invoiceId: number, lines: CreditLine[]): Promise<string | { total: number; rows: (CreditLine & { description: string })[] }> {
  const wanted = lines.filter((l) => l.amount > 0);
  if (wanted.length === 0) return 'Enter an amount on at least one line.';
  const known = await creditableLines(tx, invoiceId);
  const rows = [];
  for (const w of wanted) {
    const line = known.find((k) => k.id === w.invoiceLineId);
    if (!line) return 'A line does not belong to this invoice.';
    if (w.amount > line.net - line.credited) return `${line.description}: only THB ${fmt(line.net - line.credited)} is left to credit.`;
    rows.push({ ...w, description: line.description });
  }
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const inv = (await tx.query<{ total: number; credited: number }>(
    `select i.total, coalesce((select sum(c.total) from credit_note c where c.invoice_id = i.id), 0)::bigint as credited from invoice i where i.id = $1`, [invoiceId])).rows[0];
  if (total > inv.total - inv.credited) return `Only THB ${fmt(inv.total - inv.credited)} of this invoice is left to credit.`;
  return { total, rows };
}

export async function requestCreditNote(entityId: number, invoiceId: number, lines: CreditLine[], reason: string, who: Person, now: string): Promise<string | null> {
  if (!reason.trim()) return 'A reason is required.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const inv = (await tx.query<{ number: string; family_id: number }>('select number, family_id from invoice where id = $1 and entity_id = $2', [invoiceId, entityId])).rows[0];
    if (!inv) return 'Invoice not found.';
    const checked = await checkCreditLines(tx, invoiceId, lines);
    if (typeof checked === 'string') return checked;
    await createApproval(tx, {
      entityId, kind: 'credit_note', title: `Credit note of THB ${fmt(checked.total)} on ${inv.number}`, amount: checked.total, familyId: inv.family_id, invoiceId,
      payload: { lines: checked.rows.map((r) => ({ invoiceLineId: r.invoiceLineId, amount: r.amount })) }, reason, needs: requiredRole('credit_note', { amount: checked.total }, await rulesFor(tx, entityId)),
    }, who, now);
    return null;
  });
}

/**
 * Issue a credit note (B7): the invoice itself is never edited. If the family has already paid
 * more than the invoice is now worth, the difference moves to their family credit.
 */
export async function issueCreditNote(tx: Queryable, entityId: number, invoiceId: number, lines: CreditLine[], reason: string, date: string, approvalId: number | null): Promise<string | null> {
  const checked = await checkCreditLines(tx, invoiceId, lines);
  if (typeof checked === 'string') return checked;
  const inv = (await tx.query<{ family_id: number; number: string }>('select family_id, number from invoice where id = $1 and entity_id = $2', [invoiceId, entityId])).rows[0];
  const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
  const seq = await nextNumber(tx, entityId, 'credit_note');
  const number = `${entity.code}-${(await rulesFor(tx, entityId)).prefix.creditNote}-${date.slice(2, 4)}-${String(seq).padStart(4, '0')}`;

  // Money already received beyond the invoice's new value goes back to the family as credit.
  let excess = checked.total - Math.max(await outstanding(tx, invoiceId), 0);
  if (excess > 0) {
    const paid = (await tx.query<{ id: number; payment_id: number; amount: number }>(
      `select a.id, a.payment_id, a.amount from payment_allocation a join payment p on p.id = a.payment_id
        where a.invoice_id = $1 and p.channel <> 'credit_note' order by (p.channel = 'family_credit'), a.id desc`, [invoiceId])).rows;
    for (const a of paid) {
      if (excess <= 0) break;
      const take = Math.min(excess, a.amount);
      if (take === a.amount) await tx.query('delete from payment_allocation where id = $1', [a.id]);
      else await tx.query('update payment_allocation set amount = amount - $2 where id = $1', [a.id, take]);
      await tx.query('insert into family_credit (entity_id, family_id, payment_id, amount, note, created_on) values ($1, $2, $3, $4, $5, $6)',
        [entityId, inv.family_id, a.payment_id, take, `Credit note ${number} on ${inv.number}`, date]);
      excess -= take;
    }
  }

  const pay = (await tx.query<{ id: number }>(
    `insert into payment (entity_id, family_id, paid_at, amount, channel, reference) values ($1, $2, $3, $4, 'credit_note', $5) returning id`,
    [entityId, inv.family_id, `${date} 00:00:00`, checked.total, number])).rows[0].id;
  await tx.query('insert into payment_allocation (payment_id, invoice_id, amount) values ($1, $2, $3)', [pay, invoiceId, checked.total]);
  const cn = (await tx.query<{ id: number }>(
    `insert into credit_note (entity_id, invoice_id, family_id, number, issue_date, reason, total, payment_id, approval_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [entityId, invoiceId, inv.family_id, number, date, reason.trim(), checked.total, pay, approvalId])).rows[0].id;
  for (const r of checked.rows) {
    await tx.query('insert into credit_note_line (credit_note_id, invoice_line_id, description, amount) values ($1, $2, $3, $4)', [cn, r.invoiceLineId, r.description, r.amount]);
  }
  await refreshInvoiceStatus(tx, invoiceId);
  await log(tx, 'credit_note_issued', number, `THB ${fmt(checked.total)} on ${inv.number}: ${reason.trim()}`, entityId);
  return null;
}

// ---------------------------------------------------------------------- refunds

export async function requestRefund(entityId: number, familyId: number, amount: number, method: string, reason: string, who: Person, now: string): Promise<string | null> {
  if (!(amount > 0)) return 'Enter the amount to refund.';
  if (!['transfer', 'cash'].includes(method)) return 'Choose how the refund will be paid.';
  if (!reason.trim()) return 'A reason is required.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const fam = (await tx.query<{ name: string }>('select name from family where id = $1 and entity_id = $2', [familyId, entityId])).rows[0];
    if (!fam) return 'Family not found.';
    const waiting = (await tx.query<{ v: number }>(
      "select coalesce(sum(amount), 0)::bigint as v from approval_request where family_id = $1 and kind = 'refund' and status = 'pending'", [familyId])).rows[0].v;
    const balance = await familyCreditBalance(tx, familyId);
    if (amount > balance - waiting) return `Only THB ${fmt(balance - waiting)} of family credit is free to refund.`;
    await createApproval(tx, { entityId, kind: 'refund', title: `Refund of THB ${fmt(amount)} to ${fam.name}`, amount, familyId, payload: { method }, reason, needs: 'director' }, who, now);
    return null;
  });
}

async function approveRefund(tx: Queryable, entityId: number, familyId: number, amount: number, method: string, reason: string, date: string, approvalId: number): Promise<string | null> {
  if (amount > await familyCreditBalance(tx, familyId)) return 'the family no longer has that much credit';
  await tx.query('insert into family_credit (entity_id, family_id, amount, note, created_on) values ($1, $2, $3, $4, $5)', [entityId, familyId, -amount, 'Refund approved', date]);
  await tx.query("insert into refund (entity_id, family_id, amount, reason, method, status, approval_id, approved_on) values ($1, $2, $3, $4, $5, 'approved', $6, $7)",
    [entityId, familyId, amount, reason, method, approvalId, date]);
  return null;
}

export async function markRefundPaid(entityId: number, refundId: number, date: string, bankRef: string, by: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const r = await tx.query<{ id: number; amount: number }>(
      "update refund set status = 'paid', paid_on = $3, bank_ref = $4, paid_by = $5 where id = $1 and entity_id = $2 and status = 'approved' returning id, amount",
      [refundId, entityId, date, bankRef.trim() || null, by]);
    if (!r.rows[0]) return 'That refund is not waiting to be paid.';
    await log(tx, 'refund_paid', `refund ${refundId}`, `THB ${fmt(r.rows[0].amount)}`, entityId);
    return null;
  });
}

// -------------------------------------------------------------------- discounts

type DiscountPayload = { childId: number; kind: string; percent: number | null; amount: number | null; termId: number | null };

export async function requestDiscount(entityId: number, d: DiscountPayload, reason: string, who: Person, now: string): Promise<string | null> {
  if (!['scholarship', 'hardship', 'other'].includes(d.kind)) return 'Choose a type of discount.';
  if (!reason.trim()) return 'A reason is required.';
  if ((d.percent ? 1 : 0) + (d.amount ? 1 : 0) !== 1) return 'Enter either a percentage or a fixed amount, not both.';
  if (d.percent && !(d.percent > 0 && d.percent <= 100)) return 'The percentage must be between 1 and 100.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ name: string; family_id: number }>('select name, family_id from child where id = $1 and entity_id = $2', [d.childId, entityId])).rows[0];
    if (!child) return 'Child not found.';
    const term = d.termId ? (await tx.query<{ label: string }>("select y.name || ' ' || t.name as label from term t join academic_year y on y.id = t.year_id where t.id = $1", [d.termId])).rows[0] : null;
    const size = d.percent ? `${d.percent}% of tuition` : `THB ${fmt(d.amount!)} a term`;
    await createApproval(tx, {
      entityId, kind: 'discount', title: `${d.kind[0].toUpperCase()}${d.kind.slice(1)} discount for ${child.name}: ${size}, ${term ? term.label : 'every term from now on'}`,
      amount: d.amount ?? 0, familyId: child.family_id, payload: d, reason, needs: requiredRole('discount', { percent: d.percent, amount: d.amount ?? undefined }, await rulesFor(tx, entityId)),
    }, who, now);
    return null;
  });
}

/** Record the entitlement. If that term's invoice is already out, the discount reaches it as a credit note. */
async function grantDiscount(tx: Queryable, entityId: number, d: DiscountPayload, reason: string, date: string, approvalId: number): Promise<string | null> {
  await tx.query(
    `insert into discount_entitlement (entity_id, child_id, kind, percent, amount, term_id, reason, approval_id, created_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [entityId, d.childId, d.kind, d.percent, d.amount, d.termId, reason, approvalId, date]);
  if (!d.termId) return null;
  const line = (await tx.query<{ invoice_id: number; id: number; gross: number; net: number; credited: number }>(
    `select l.invoice_id, l.id, l.gross, l.net, coalesce((select sum(c.amount) from credit_note_line c where c.invoice_line_id = l.id), 0)::bigint as credited
       from invoice i join invoice_line l on l.invoice_id = i.id join fee_item f on f.id = l.fee_item_id
      where i.child_id = $1 and i.term_id = $2 and i.kind = 'term' and f.declared_category = 'tuition' limit 1`, [d.childId, d.termId])).rows[0];
  if (!line) return null; // not invoiced yet: the invoice run will apply it
  const want = d.percent ? roundTo((line.gross * d.percent) / 100, 100) : d.amount!;
  const amount = Math.min(want, line.net - line.credited);
  if (amount <= 0) return null;
  return issueCreditNote(tx, entityId, line.invoice_id, [{ invoiceLineId: line.id, amount }], `Discount approved after the invoice was issued: ${reason}`, date, approvalId);
}

export async function setStaffChild(entityId: number, childId: number, value: boolean): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const r = await tx.query<{ name: string }>('update child set staff_child = $3 where id = $1 and entity_id = $2 returning name', [childId, entityId, value]);
    if (r.rows[0]) await log(tx, 'staff_child_flag', r.rows[0].name, value ? 'set' : 'removed', entityId);
  });
}

export async function endDiscount(entityId: number, entitlementId: number): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const r = await tx.query<{ id: number }>("update discount_entitlement set status = 'ended' where id = $1 and entity_id = $2 and status = 'active' returning id", [entitlementId, entityId]);
    if (r.rows[0]) await log(tx, 'discount_ended', `entitlement ${entitlementId}`, '', entityId);
  });
}

// -------------------------------------------------------------- instalment plans

export async function requestInstalmentPlan(entityId: number, invoiceId: number, count: number, firstDue: string, reason: string, who: Person, now: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDue)) return 'A date for the first instalment is required.';
  if (!reason.trim()) return 'A reason is required.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const most = (await rulesFor(tx, entityId)).maxInstalments;
    if (!(count >= 2 && count <= most)) return `Choose between 2 and ${most} instalments.`;
    const inv = (await tx.query<{ number: string; family_id: number }>('select number, family_id from invoice where id = $1 and entity_id = $2', [invoiceId, entityId])).rows[0];
    if (!inv) return 'Invoice not found.';
    const due = await outstanding(tx, invoiceId);
    if (due <= 0) return 'This invoice has nothing left to pay.';
    const busy = (await tx.query<{ n: number }>(
      `select (select count(*) from instalment_plan where invoice_id = $1 and status = 'active')
            + (select count(*) from approval_request where invoice_id = $1 and kind = 'instalment_plan' and status = 'pending') as n`, [invoiceId])).rows[0].n;
    if (busy) return 'This invoice already has an instalment plan, or one waiting for approval.';
    await createApproval(tx, {
      entityId, kind: 'instalment_plan', title: `Instalment plan on ${inv.number}: THB ${fmt(due)} in ${count} monthly parts from ${firstDue}`, amount: due,
      familyId: inv.family_id, invoiceId, payload: { count, firstDue }, reason, needs: 'director',
    }, who, now);
    return null;
  });
}

async function startPlan(tx: Queryable, entityId: number, invoiceId: number, count: number, firstDue: string, reason: string, date: string, approvalId: number): Promise<string | null> {
  const due = await outstanding(tx, invoiceId);
  if (due <= 0) return 'the invoice has been paid since the request';
  const inv = (await tx.query<{ family_id: number; paid: number }>('select family_id, invoice_paid(id) as paid from invoice where id = $1', [invoiceId])).rows[0];
  const plan = (await tx.query<{ id: number }>(
    'insert into instalment_plan (entity_id, family_id, invoice_id, reason, baseline_paid, approval_id, created_on) values ($1, $2, $3, $4, $5, $6, $7) returning id',
    [entityId, inv.family_id, invoiceId, reason, inv.paid, approvalId, date])).rows[0].id;
  for (const s of splitInstalments(due, count, firstDue)) {
    await tx.query('insert into instalment (plan_id, seq, due_date, amount) values ($1, $2, $3, $4)', [plan, s.seq, s.due_date, s.amount]);
  }
  return null;
}

export type InstalmentRow = { seq: number; due_date: string; amount: number; paid: number; state: 'paid' | 'part' | 'due' | 'overdue' };

/** The schedule of an invoice's active plan, with each instalment marked from what has been paid since it began. */
export async function planSchedule(tx: Queryable, invoiceId: number, today: string): Promise<{ reason: string; rows: InstalmentRow[] } | null> {
  const plan = (await tx.query<{ id: number; reason: string; baseline_paid: number; paid: number }>(
    "select p.id, p.reason, p.baseline_paid, invoice_paid(p.invoice_id) as paid from instalment_plan p where p.invoice_id = $1 and p.status in ('active', 'completed') order by p.id desc limit 1", [invoiceId])).rows[0];
  if (!plan) return null;
  let left = plan.paid - plan.baseline_paid;
  const rows = (await tx.query<{ seq: number; due_date: string; amount: number }>('select seq, due_date, amount from instalment where plan_id = $1 order by seq', [plan.id])).rows.map((s) => {
    const paid = Math.max(0, Math.min(left, s.amount));
    left -= paid;
    const state: InstalmentRow['state'] = paid >= s.amount ? 'paid' : s.due_date < today ? 'overdue' : paid > 0 ? 'part' : 'due';
    return { ...s, paid, state };
  });
  return { reason: plan.reason, rows };
}

/** What the QR on an invoice asks for: the next instalment when there is a plan, otherwise everything outstanding. */
export async function amountToAsk(tx: Queryable, invoiceId: number, today: string): Promise<number> {
  const due = Math.max(await outstanding(tx, invoiceId), 0);
  const plan = due > 0 ? await planSchedule(tx, invoiceId, today) : null;
  const next = plan?.rows.find((r) => r.state !== 'paid');
  return next ? Math.min(due, next.amount - next.paid) : due;
}

// ---------------------------------------------------------------- billing notes

/** One document that gathers a family's open invoices, with what is still owed on each (ใบวางบิล). */
export async function issueBillingNote(entityId: number, familyId: number, invoiceIds: number[], by: string, today: string): Promise<{ id?: number; error?: string }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const open = (await tx.query<{ id: number; due: number; due_date: string }>(
      `select i.id, i.total - invoice_paid(i.id) as due, i.due_date from invoice i
        where i.entity_id = $1 and i.family_id = $2 and i.total > invoice_paid(i.id) and ($3::int[] is null or i.id = any($3::int[])) order by i.id`,
      [entityId, familyId, invoiceIds.length ? invoiceIds : null])).rows;
    if (open.length === 0) return { error: 'This family has no open invoice to put on a billing note.' };
    const rules = await rulesFor(tx, entityId);
    const seq = await nextNumber(tx, entityId, 'billing_note');
    const number = `${entity.code}-${rules.prefix.billingNote}-${today.slice(2, 4)}-${String(seq).padStart(4, '0')}`;
    const latest = open.reduce((d, i) => (i.due_date > d ? i.due_date : d), today);
    const total = open.reduce((s, i) => s + i.due, 0);
    const id = (await tx.query<{ id: number }>(
      'insert into billing_note (entity_id, family_id, number, issue_date, due_date, total, created_by) values ($1, $2, $3, $4, $5, $6, $7) returning id',
      [entityId, familyId, number, today, latest, total, by])).rows[0].id;
    for (const i of open) await tx.query('insert into billing_note_invoice (billing_note_id, invoice_id, amount) values ($1, $2, $3)', [id, i.id, i.due]);
    await log(tx, 'billing_note_issued', number, `${open.length} invoices, THB ${fmt(total)}`, entityId);
    return { id };
  });
}

// -------------------------------------------------------------- counter payments

/** Cash or card taken at the school office. A receipt is issued at once; the money reaches the bank later. */
export async function recordCounterPayment(entityId: number, invoiceId: number, amount: number, channel: string, reference: string, paidAt: string, by: string): Promise<string | null> {
  if (!(amount > 0)) return 'Enter the amount received.';
  if (channel !== 'cash' && channel !== 'card') return 'Choose cash or card.';
  if (channel === 'card' && !reference.trim()) return 'Enter the card slip number.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const inv = (await tx.query<{ family_id: number; number: string }>('select family_id, number from invoice where id = $1 and entity_id = $2', [invoiceId, entityId])).rows[0];
    if (!inv) return 'Invoice not found.';
    await postPayment(tx, { entityId, familyId: inv.family_id, invoiceId, amount, channel, paidAt, bankRef: null, recordedBy: by, reference: reference.trim() || null });
    await log(tx, 'counter_payment', inv.number, `THB ${fmt(amount)} ${channel}`, entityId);
    return null;
  });
}

export type Unbanked = { channel: string; n: number; total: number };

/** Counter takings that no bank statement line accounts for yet. */
export async function unbankedTakings(tx: Queryable, entityId: number): Promise<Unbanked[]> {
  return (await tx.query<Unbanked>(
    `select p.channel, count(*) as n, sum(p.amount)::bigint as total from payment p
      where p.entity_id = $1 and p.channel in ('cash', 'card') and not exists (select 1 from statement_match m where m.payment_id = p.id)
      group by p.channel`, [entityId])).rows;
}


/**
 * Match one bank credit to all the counter takings of a channel not yet banked. A cash deposit must
 * equal them exactly; a card settlement may be short by the bank's fee, which is recorded on the line.
 */
export async function matchCounterDeposit(entityId: number, lineId: number, channel: string): Promise<string | null> {
  if (channel !== 'cash' && channel !== 'card') return 'Choose cash or card.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const line = (await tx.query<{ amount: number; classification: string }>('select amount, classification from bank_statement_line where id = $1 and entity_id = $2', [lineId, entityId])).rows[0];
    if (!line || line.classification !== 'unmatched') return 'That bank line is already accounted for.';
    const pays = (await tx.query<{ id: number; amount: number }>(
      `select p.id, p.amount from payment p where p.entity_id = $1 and p.channel = $2 and not exists (select 1 from statement_match m where m.payment_id = p.id)`, [entityId, channel])).rows;
    const total = pays.reduce((s, p) => s + p.amount, 0);
    if (pays.length === 0) return `There are no ${channel} takings waiting to be banked.`;
    const fee = total - line.amount;
    const feeLimit = (await rulesFor(tx, entityId)).cardFeeLimitPct / 100; // a settlement short by more than this is not treated as a card fee
    if (channel === 'cash' && fee !== 0) return `The deposit is THB ${fmt(line.amount)} but the cash receipts not yet banked come to THB ${fmt(total)}.`;
    if (channel === 'card' && (fee < 0 || fee > total * feeLimit)) return `The settlement of THB ${fmt(line.amount)} does not fit card takings of THB ${fmt(total)}.`;
    for (const p of pays) await tx.query("insert into statement_match values ($1, $2, $3, 'manual')", [lineId, p.id, p.amount]);
    await tx.query("update bank_statement_line set classification = 'receipt', fee = $2 where id = $1", [lineId, fee]);
    await log(tx, 'counter_deposit_matched', `statement line ${lineId}`, `${pays.length} ${channel} payments${fee ? `, fee THB ${fmt(fee)}` : ''}`, entityId);
    return null;
  });
}
