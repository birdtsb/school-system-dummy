// Purchase requests and the petty cash float.

import { log, nextNumber } from './collection';
import { getDb, type Queryable } from './db';
import { createApproval, type Person } from './finance';
import { requiredRole } from './finance-rules';
import { rulesFor } from './settings';
import { fmt } from './money';

export const CATEGORIES = ['Teaching materials', 'Classroom supplies', 'Maintenance', 'Kitchen', 'Office', 'Events', 'Uniform and book stock'];

export async function createPurchaseRequest(
  entityId: number, a: { category: string; description: string; supplier: string; amount: number; neededBy: string }, who: Person, today: string, now: string,
): Promise<string | null> {
  if (!CATEGORIES.includes(a.category)) return 'Choose a category.';
  if (!a.description.trim()) return 'Say what is to be bought.';
  if (!(a.amount > 0)) return 'Enter the expected cost.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const rules = await rulesFor(tx, entityId);
    const seq = await nextNumber(tx, entityId, 'purchase_request');
    const number = `${entity.code}-PR-${today.slice(2, 4)}-${String(seq).padStart(4, '0')}`;
    const approval = await createApproval(tx, {
      entityId, kind: 'purchase_request', title: `${number}: ${a.description.trim()} (${a.category})`, amount: a.amount,
      payload: { number }, reason: a.supplier.trim() ? `Supplier: ${a.supplier.trim()}` : 'No supplier named', needs: requiredRole('purchase_request', { amount: a.amount }, rules),
    }, who, now);
    await tx.query(
      `insert into purchase_request (entity_id, number, requested_by_id, requested_by, requested_on, category, description, supplier, amount, needed_by, approval_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [entityId, number, who.id, who.name, today, a.category, a.description.trim(), a.supplier.trim() || null, a.amount, /^\d{4}-\d{2}-\d{2}$/.test(a.neededBy) ? a.neededBy : null, approval]);
    return null;
  });
}

export async function pettyCashBalance(tx: Queryable, entityId: number): Promise<{ balance: number; float: number }> {
  return (await tx.query<{ balance: number; float: number }>(
    `select coalesce(sum(amount), 0)::bigint as balance, coalesce(sum(amount) filter (where kind = 'float'), 0)::bigint as float from petty_cash_txn where entity_id = $1`, [entityId])).rows[0];
}

/** Record that an approved request has been bought, from the bank or from petty cash. */
export async function markPurchased(entityId: number, requestId: number, actual: number, paidFrom: string, receiptRef: string, date: string, by: string): Promise<string | null> {
  if (!(actual > 0)) return 'Enter what was actually paid.';
  if (paidFrom !== 'petty_cash' && paidFrom !== 'bank') return 'Choose where the money came from.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const pr = (await tx.query<{ number: string; status: string; category: string; description: string }>(
      'select number, status, category, description from purchase_request where id = $1 and entity_id = $2', [requestId, entityId])).rows[0];
    if (!pr || pr.status !== 'approved') return 'Only an approved request can be marked as bought.';
    if (paidFrom === 'petty_cash') {
      const { balance } = await pettyCashBalance(tx, entityId);
      if (actual > balance) return `Petty cash holds only THB ${fmt(balance)}. Pay from the bank, or top the float up first.`;
      await tx.query(
        `insert into petty_cash_txn (entity_id, txn_date, kind, amount, category, description, purchase_request_id, recorded_by) values ($1, $2, 'out', $3, $4, $5, $6, $7)`,
        [entityId, date, -actual, pr.category, `${pr.number}: ${pr.description}`, requestId, by]);
    }
    await tx.query("update purchase_request set status = 'purchased', purchased_on = $2, actual_amount = $3, paid_from = $4, receipt_ref = $5 where id = $1",
      [requestId, date, actual, paidFrom, receiptRef.trim() || null]);
    await log(tx, 'purchase_made', pr.number, `THB ${fmt(actual)} from ${paidFrom === 'bank' ? 'the bank' : 'petty cash'}`, entityId);
    return null;
  });
}

/** A small expense straight from petty cash. Above the limit it needs a purchase request first. */
export async function pettyCashOut(entityId: number, amount: number, category: string, description: string, date: string, by: string): Promise<string | null> {
  if (!(amount > 0)) return 'Enter the amount.';
  if (!CATEGORIES.includes(category)) return 'Choose a category.';
  if (!description.trim()) return 'Say what it was for.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const limit = (await rulesFor(tx, entityId)).pettyCashLimit;
    if (amount > limit) return `Anything over THB ${fmt(limit)} needs a purchase request first.`;
    const { balance } = await pettyCashBalance(tx, entityId);
    if (amount > balance) return `Petty cash holds only THB ${fmt(balance)}.`;
    await tx.query(`insert into petty_cash_txn (entity_id, txn_date, kind, amount, category, description, recorded_by) values ($1, $2, 'out', $3, $4, $5, $6)`,
      [entityId, date, -amount, category, description.trim(), by]);
    await log(tx, 'petty_cash_out', category, `THB ${fmt(amount)}: ${description.trim()}`, entityId);
    return null;
  });
}

/** Top petty cash back up to the float. The vouchers it reimburses are tied to the top-up as the claim sheet. */
export async function replenishPettyCash(entityId: number, date: string, by: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { balance, float } = await pettyCashBalance(tx, entityId);
    const need = float - balance;
    if (float <= 0) return 'Set a float first.';
    if (need <= 0) return 'Petty cash is already at the float.';
    const id = (await tx.query<{ id: number }>(
      `insert into petty_cash_txn (entity_id, txn_date, kind, amount, description, recorded_by) values ($1, $2, 'replenish', $3, 'Top-up to the float', $4) returning id`,
      [entityId, date, need, by])).rows[0].id;
    await tx.query("update petty_cash_txn set replenish_id = $2 where entity_id = $1 and kind = 'out' and replenish_id is null", [entityId, id]);
    await log(tx, 'petty_cash_replenished', `THB ${fmt(need)}`, '', entityId);
    return null;
  });
}

export async function setPettyCashFloat(entityId: number, amount: number, date: string, by: string): Promise<string | null> {
  if (!(amount > 0)) return 'Enter the float.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { float } = await pettyCashBalance(tx, entityId);
    if (float > 0) return 'A float is already set.';
    await tx.query(`insert into petty_cash_txn (entity_id, txn_date, kind, amount, description, recorded_by) values ($1, $2, 'float', $3, 'Opening float', $4)`, [entityId, date, amount, by]);
    await log(tx, 'petty_cash_float', `THB ${fmt(amount)}`, '', entityId);
    return null;
  });
}
