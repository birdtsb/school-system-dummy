// Bill setup: the price list by level, charges added for a level, a class or one child,
// items a child is not charged, and the optional items a family chose.
// Nothing here touches an invoice that is already issued.

import { log } from './collection';
import { getDb } from './db';
import { fmt } from './money';

export type PriceCell = { levelId: number; feeItemId: number; amount: number };

/** Save the price grid and subsidy rates for a school and year. Only changed cells are written. */
export async function savePrices(entityId: number, yearId: number, cells: PriceCell[], subsidies: { levelId: number; amount: number }[]): Promise<{ changed: number; error?: string }> {
  if (cells.some((c) => !(c.amount >= 0)) || subsidies.some((s) => !(s.amount >= 0))) return { changed: 0, error: 'A price cannot be negative. Leave a cell at 0 if the item is not charged at that level.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    let changed = 0;
    for (const c of cells) {
      const before = (await tx.query<{ amount: number }>(
        'select amount from price_list where entity_id = $1 and year_id = $2 and level_id = $3 and fee_item_id = $4', [entityId, yearId, c.levelId, c.feeItemId])).rows[0];
      if (before?.amount === c.amount || (!before && c.amount === 0)) continue;
      await tx.query(
        `insert into price_list (entity_id, year_id, level_id, fee_item_id, amount) values ($1, $2, $3, $4, $5)
         on conflict (entity_id, year_id, level_id, fee_item_id) do update set amount = excluded.amount`, [entityId, yearId, c.levelId, c.feeItemId, c.amount]);
      changed++;
    }
    for (const s of subsidies) {
      const before = (await tx.query<{ amount: number }>('select amount from subsidy_rate where entity_id = $1 and year_id = $2 and level_id = $3', [entityId, yearId, s.levelId])).rows[0];
      if (before?.amount === s.amount || (!before && s.amount === 0)) continue;
      await tx.query(
        `insert into subsidy_rate (entity_id, year_id, level_id, amount) values ($1, $2, $3, $4)
         on conflict (entity_id, year_id, level_id) do update set amount = excluded.amount`, [entityId, yearId, s.levelId, s.amount]);
      changed++;
    }
    if (changed) await log(tx, 'price_list_saved', `year ${yearId}`, `${changed} prices changed`, entityId);
    return { changed };
  });
}

export type FeeItemInput = { name: string; type: string; proratable: boolean; category: string };

/** Add an item to the fee list. It is charged once a price is set for a level. */
export async function addFeeItem(entityId: number, a: FeeItemInput): Promise<string | null> {
  const name = a.name.trim();
  if (!name) return 'The item needs a name.';
  if (!['per_term', 'one_off', 'optional'].includes(a.type)) return 'Choose how the item is charged.';
  if (!['tuition', 'other'].includes(a.category)) return 'Choose a category.';
  const code = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || 'ITEM';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const taken = (await tx.query<{ n: number }>('select count(*) as n from fee_item where code = $1 or lower(name) = lower($2)', [code, name])).rows[0].n;
    if (taken) return 'There is already an item with that name.';
    await tx.query('insert into fee_item (code, name, type, proratable, declared_category) values ($1, $2, $3, $4, $5)', [code, name, a.type, a.type === 'one_off' ? false : a.proratable, a.category]);
    await log(tx, 'fee_item_added', name, a.type, entityId);
    return null;
  });
}

export type ChargeInput = { termId: number; scope: string; targetId: number; description: string; amount: number };

/** Add a charge (or, with a negative amount, an allowance) for a level, a class or one child in a term. */
export async function addCharge(entityId: number, a: ChargeInput, by: string, today: string): Promise<string | null> {
  if (!['level', 'class', 'child'].includes(a.scope)) return 'Choose who the charge is for.';
  if (!a.description.trim()) return 'Describe the charge as it should appear on the invoice.';
  if (!a.amount) return 'Enter an amount. Use a minus sign for an allowance.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const term = (await tx.query<{ year_id: number; label: string }>("select t.year_id, y.name || ' ' || t.name as label from term t join academic_year y on y.id = t.year_id where t.id = $1", [a.termId])).rows[0];
    if (!term) return 'Choose a term.';
    let who = '';
    if (a.scope === 'level') {
      who = (await tx.query<{ name: string }>('select name from level where id = $1', [a.targetId])).rows[0]?.name ?? '';
    } else if (a.scope === 'class') {
      who = (await tx.query<{ name: string }>('select name from class where id = $1 and entity_id = $2 and year_id = $3', [a.targetId, entityId, term.year_id])).rows[0]?.name ?? '';
    } else {
      who = (await tx.query<{ name: string }>('select name from child where id = $1 and entity_id = $2', [a.targetId, entityId])).rows[0]?.name ?? '';
    }
    if (!who) return 'That level, class or child was not found in this school and year.';
    await tx.query(
      `insert into fee_charge (entity_id, term_id, scope, level_id, class_id, child_id, description, amount, created_by, created_on)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [entityId, a.termId, a.scope, a.scope === 'level' ? a.targetId : null, a.scope === 'class' ? a.targetId : null, a.scope === 'child' ? a.targetId : null,
        a.description.trim(), a.amount, by, today]);
    await log(tx, 'fee_charge_added', `${who}, ${term.label}`, `${a.description.trim()}: THB ${fmt(a.amount)}`, entityId);
    return null;
  });
}

export async function removeCharge(entityId: number, chargeId: number): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const r = await tx.query<{ description: string }>('update fee_charge set active = false where id = $1 and entity_id = $2 and active returning description', [chargeId, entityId]);
    if (r.rows[0]) await log(tx, 'fee_charge_removed', r.rows[0].description, '', entityId);
  });
}

/** One child's own set-up for a term: which price-list items are left off, and which optional items are on. */
export async function saveChildBilling(
  entityId: number, childId: number, termId: number, excluded: number[], optional: number[], reason: string, by: string,
): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ name: string }>('select name from child where id = $1 and entity_id = $2', [childId, entityId])).rows[0];
    if (!child) return 'Child not found.';
    const before = (await tx.query<{ fee_item_id: number }>('select fee_item_id from fee_exclusion where child_id = $1 and term_id = $2', [childId, termId])).rows.map((r) => r.fee_item_id);
    const added = excluded.filter((id) => !before.includes(id));
    if (added.length && !reason.trim()) return 'Give a reason for leaving an item off this child\'s bill.';
    await tx.query('delete from fee_exclusion where child_id = $1 and term_id = $2 and fee_item_id <> all($3::int[])', [childId, termId, excluded]);
    for (const id of added) {
      await tx.query('insert into fee_exclusion (child_id, term_id, fee_item_id, reason, created_by) values ($1, $2, $3, $4, $5)', [childId, termId, id, reason.trim(), by]);
    }
    await tx.query('delete from fee_assignment where child_id = $1 and fee_item_id <> all($2::int[])', [childId, optional]);
    for (const id of optional) await tx.query('insert into fee_assignment (child_id, fee_item_id) values ($1, $2) on conflict do nothing', [childId, id]);
    await log(tx, 'child_billing_saved', child.name, `${excluded.length} items left off, ${optional.length} optional items`, entityId);
    return null;
  });
}
