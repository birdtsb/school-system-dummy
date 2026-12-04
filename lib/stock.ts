// Shop and stock: uniforms, books and other items. A sale is an invoice, like everything else that is billed.

import { applyFamilyCredit, log, newInvoiceNumber, nextNumber } from './collection';
import { rulesFor } from './settings';
import { getDb } from './db';
import { addDays, fmt } from './money';

export type StockRow = { id: number; sku: string; name: string; category: string; size: string | null; price: number; reorder_level: number; on_hand: number; cost: number | null };

export const STOCK_SQL = `
  select i.id, i.sku, i.name, i.category, i.size, i.price, i.reorder_level, i.cost,
         coalesce((select sum(m.qty) from stock_movement m where m.item_id = i.id), 0)::int as on_hand
    from stock_item i`;

export async function moveStock(entityId: number, itemId: number, qty: number, kind: 'receive' | 'adjust', note: string, by: string, now: string): Promise<string | null> {
  if (!Number.isInteger(qty) || qty === 0) return 'Enter a whole number of items.';
  if (kind === 'receive' && qty < 0) return 'A delivery adds stock. Use an adjustment to take stock off.';
  if (kind === 'adjust' && !note.trim()) return 'An adjustment needs a reason, such as a stock count or damage.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const item = (await tx.query<StockRow>(`${STOCK_SQL} where i.id = $1 and i.entity_id = $2`, [itemId, entityId])).rows[0];
    if (!item) return 'Choose an item.';
    if (item.on_hand + qty < 0) return `Only ${item.on_hand} in stock, so ${-qty} cannot be taken off.`;
    await tx.query('insert into stock_movement (entity_id, item_id, qty, kind, note, moved_at, moved_by) values ($1, $2, $3, $4, $5, $6, $7)',
      [entityId, itemId, qty, kind, note.trim() || null, now, by]);
    return null;
  });
}

export type SaleLine = { itemId: number; qty: number };
export type OtherLine = { description: string; amount: number };

/**
 * Sell to a child's family: any number of stock lines, plus lines for things that are not stock
 * (a lost-card fee, a trip payment). One shop invoice, and the stock comes off in the same step.
 */
export async function sellToChild(
  entityId: number, childId: number, lines: SaleLine[], today: string, by: string, now: string, others: OtherLine[] = [],
): Promise<{ invoiceId?: number; error?: string }> {
  const wanted = lines.filter((l) => l.itemId && l.qty > 0);
  const extra = others.filter((o) => o.description.trim() && o.amount > 0);
  if (lines.some((l) => l.itemId && !(Number.isInteger(l.qty) && l.qty > 0))) return { error: 'Enter a whole quantity for every item chosen.' };
  if (wanted.length + extra.length === 0) return { error: 'Choose at least one item and a quantity.' };
  if (new Set(wanted.map((l) => l.itemId)).size !== wanted.length) return { error: 'The same item is listed twice. Put it on one line.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ family_id: number; code: string }>('select family_id, code from child where id = $1 and entity_id = $2', [childId, entityId])).rows[0];
    if (!child) return { error: 'Choose a child.' };
    const term = (await tx.query<{ id: number; seq: number; year_name: string }>(
      `select t.id, t.seq, y.name as year_name from term t join academic_year y on y.id = t.year_id
        order by (t.end_date >= $1::date) desc, case when t.end_date >= $1::date then t.start_date end, t.start_date desc limit 1`, [today])).rows[0];
    const picked = [];
    for (const l of wanted) {
      const item = (await tx.query<{ id: number; name: string; size: string | null; price: number; on_hand: number }>(
        `select i.id, i.name, i.size, i.price, coalesce((select sum(m.qty) from stock_movement m where m.item_id = i.id), 0)::int as on_hand
           from stock_item i where i.id = $1 and i.entity_id = $2`, [l.itemId, entityId])).rows[0];
      if (!item) return { error: 'Choose an item.' };
      if (item.on_hand < l.qty) return { error: `Only ${item.on_hand} of ${item.name}${item.size ? ` (${item.size})` : ''} in stock.` };
      picked.push({ item, qty: l.qty });
    }
    const rules = await rulesFor(tx, entityId);
    const { number, ref2 } = await newInvoiceNumber(tx, entityId, term, rules);
    const total = picked.reduce((s, p) => s + p.item.price * p.qty, 0) + extra.reduce((s, o) => s + o.amount, 0);
    const invoiceId = (await tx.query<{ id: number }>(
      `insert into invoice (entity_id, family_id, child_id, term_id, kind, number, issue_date, due_date, ref1, ref2, total)
       values ($1, $2, $3, $4, 'shop', $5, $6, $7, $8, $9, $10) returning id`,
      [entityId, child.family_id, childId, term.id, number, today, addDays(today, rules.otherInvoiceDays), child.code, ref2, total])).rows[0].id;
    for (const p of picked) {
      const label = `${p.item.name}${p.item.size ? ` (${p.item.size})` : ''}${p.qty > 1 ? ` × ${p.qty}` : ''}`;
      await tx.query(
        `insert into invoice_line (invoice_id, fee_item_id, kind, description, unit_price, proration_num, proration_den, gross, discount, net)
         values ($1, null, 'shop', $2, $3, $4, 1, $5, 0, $5)`, [invoiceId, label, p.item.price, p.qty, p.item.price * p.qty]);
      await tx.query(
        "insert into stock_movement (entity_id, item_id, qty, kind, invoice_id, note, moved_at, moved_by) values ($1, $2, $3, 'sale', $4, null, $5, $6)",
        [entityId, p.item.id, -p.qty, invoiceId, now, by]);
    }
    for (const o of extra) {
      await tx.query(
        `insert into invoice_line (invoice_id, fee_item_id, kind, description, unit_price, proration_num, proration_den, gross, discount, net)
         values ($1, null, 'shop', $2, $3, 1, 1, $3, 0, $3)`, [invoiceId, o.description.trim(), o.amount]);
    }
    await applyFamilyCredit(tx, entityId, child.family_id, invoiceId, today);
    await log(tx, 'shop_sale', number, `${picked.length + extra.length} lines, THB ${fmt(total)}`, entityId);
    return { invoiceId };
  });
}

// ----------------------------------------------------------------- goods received

export type GrnInput = {
  supplier: string; deliveryRef: string; purchaseRequestId: number | null; note: string; receivedOn: string;
  lines: { itemId: number; qty: number; unitCost: number }[];
};

/** Record a delivery as a goods received note: every line adds to stock, and the note keeps what came, from whom, at what cost. */
export async function receiveGoods(entityId: number, a: GrnInput, by: string, now: string): Promise<{ id?: number; number?: string; error?: string }> {
  if (!a.supplier.trim()) return { error: 'Name the supplier.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.receivedOn)) return { error: 'Enter the date the goods arrived.' };
  if (a.lines.some((l) => l.itemId && !(Number.isInteger(l.qty) && l.qty > 0))) return { error: 'Enter a whole quantity for every item chosen.' };
  const lines = a.lines.filter((l) => l.itemId && l.qty > 0);
  if (lines.length === 0) return { error: 'Choose at least one item and the quantity received.' };
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) return { error: 'The same item is listed twice. Put it on one line.' };
  if (lines.some((l) => l.unitCost < 0)) return { error: 'A cost cannot be negative.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    for (const l of lines) {
      const ok = (await tx.query<{ id: number }>('select id from stock_item where id = $1 and entity_id = $2', [l.itemId, entityId])).rows[0];
      if (!ok) return { error: 'An item does not belong to this school.' };
    }
    if (a.purchaseRequestId) {
      const pr = (await tx.query<{ status: string }>('select status from purchase_request where id = $1 and entity_id = $2', [a.purchaseRequestId, entityId])).rows[0];
      if (!pr || !['approved', 'purchased'].includes(pr.status)) return { error: 'Only an approved purchase request can be received against.' };
    }
    const rules = await rulesFor(tx, entityId);
    const seq = await nextNumber(tx, entityId, 'grn');
    const number = `${entity.code}-${rules.prefix.grn}-${a.receivedOn.slice(2, 4)}-${String(seq).padStart(4, '0')}`;
    const id = (await tx.query<{ id: number }>(
      `insert into goods_receipt (entity_id, number, received_on, supplier, delivery_ref, purchase_request_id, note, received_by, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [entityId, number, a.receivedOn, a.supplier.trim(), a.deliveryRef.trim() || null, a.purchaseRequestId, a.note.trim() || null, by, now])).rows[0].id;
    for (const l of lines) {
      await tx.query('insert into goods_receipt_line (goods_receipt_id, item_id, qty, unit_cost) values ($1, $2, $3, $4)', [id, l.itemId, l.qty, l.unitCost]);
      await tx.query(
        "insert into stock_movement (entity_id, item_id, qty, kind, note, moved_at, moved_by, goods_receipt_id) values ($1, $2, $3, 'receive', $4, $5, $6, $7)",
        [entityId, l.itemId, l.qty, `${number} · ${a.supplier.trim()}`, now, by, id]);
      if (l.unitCost > 0) await tx.query('update stock_item set cost = $2 where id = $1', [l.itemId, l.unitCost]);
    }
    const value = lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
    await log(tx, 'goods_received', number, `${a.supplier.trim()}: ${lines.length} lines, ${lines.reduce((s, l) => s + l.qty, 0)} units${value ? `, THB ${fmt(value)}` : ''}`, entityId);
    return { id, number };
  });
}

export type ItemInput = { sku: string; name: string; category: string; size: string; price: number; reorderLevel: number };

export async function addStockItem(entityId: number, a: ItemInput): Promise<string | null> {
  if (!a.sku.trim() || !a.name.trim()) return 'An item needs a code and a name.';
  if (!['uniform', 'book', 'other'].includes(a.category)) return 'Choose a category.';
  if (!(a.price >= 0)) return 'Enter the selling price.';
  if (!(Number.isInteger(a.reorderLevel) && a.reorderLevel >= 0)) return 'The reorder level is a whole number.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const dup = (await tx.query<{ n: number }>('select count(*) as n from stock_item where entity_id = $1 and upper(sku) = upper($2)', [entityId, a.sku.trim()])).rows[0].n;
    if (dup) return 'That item code is already used.';
    await tx.query('insert into stock_item (entity_id, sku, name, category, size, price, reorder_level) values ($1, $2, $3, $4, $5, $6, $7)',
      [entityId, a.sku.trim().toUpperCase(), a.name.trim(), a.category, a.size.trim() || null, a.price, a.reorderLevel]);
    await log(tx, 'stock_item_added', `${a.name.trim()}${a.size.trim() ? ` (${a.size.trim()})` : ''}`, a.sku.trim().toUpperCase(), entityId);
    return null;
  });
}
