// Shop and stock: uniforms, books and other items. A sale is an invoice, like everything else that is billed.

import { applyFamilyCredit, log, nextNumber } from './collection';
import { getDb } from './db';
import { addDays } from './money';

export type StockRow = { id: number; sku: string; name: string; category: string; size: string | null; price: number; reorder_level: number; on_hand: number };

export const STOCK_SQL = `
  select i.id, i.sku, i.name, i.category, i.size, i.price, i.reorder_level,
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

/** Sell items to a child's family: one shop invoice, and the stock comes off in the same step. */
export async function sellToChild(entityId: number, childId: number, lines: { itemId: number; qty: number }[], today: string, by: string, now: string): Promise<{ invoiceId?: number; error?: string }> {
  const wanted = lines.filter((l) => l.itemId && l.qty > 0);
  if (wanted.length === 0) return { error: 'Choose at least one item and a quantity.' };
  if (new Set(wanted.map((l) => l.itemId)).size !== wanted.length) return { error: 'The same item is listed twice. Put it on one line.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ family_id: number; code: string }>('select family_id, code from child where id = $1 and entity_id = $2', [childId, entityId])).rows[0];
    if (!child) return { error: 'Choose a child.' };
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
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
    const yy = term.year_name.slice(-2);
    const seq = await nextNumber(tx, entityId, 'invoice');
    const total = picked.reduce((s, p) => s + p.item.price * p.qty, 0);
    const invoiceId = (await tx.query<{ id: number }>(
      `insert into invoice (entity_id, family_id, child_id, term_id, kind, number, issue_date, due_date, ref1, ref2, total)
       values ($1, $2, $3, $4, 'shop', $5, $6, $7, $8, $9, $10) returning id`,
      [entityId, child.family_id, childId, term.id, `${entity.code}-INV-${yy}-${String(seq).padStart(5, '0')}`, today, addDays(today, 7),
        child.code, `${yy}${term.seq}${String(seq).padStart(5, '0')}`, total])).rows[0].id;
    for (const p of picked) {
      const label = `${p.item.name}${p.item.size ? ` (${p.item.size})` : ''}${p.qty > 1 ? ` × ${p.qty}` : ''}`;
      await tx.query(
        `insert into invoice_line (invoice_id, fee_item_id, kind, description, unit_price, proration_num, proration_den, gross, discount, net)
         values ($1, null, 'shop', $2, $3, 1, 1, $4, 0, $4)`, [invoiceId, label, p.item.price, p.item.price * p.qty]);
      await tx.query(
        "insert into stock_movement (entity_id, item_id, qty, kind, invoice_id, note, moved_at, moved_by) values ($1, $2, $3, 'sale', $4, null, $5, $6)",
        [entityId, p.item.id, -p.qty, invoiceId, now, by]);
    }
    await applyFamilyCredit(tx, entityId, child.family_id, invoiceId, today);
    await log(tx, 'shop_sale', `invoice ${invoiceId}`, `${picked.length} lines`);
    return { invoiceId };
  });
}
