import Link from 'next/link';
import { addStockItemAction, receiveGoodsAction, sellAction, stockMoveAction } from '../ops-actions';
import { LineItems } from '@/components/LineItems';
import { pickTab, Tabs } from '@/components/Tabs';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { rulesFor } from '@/lib/settings';
import { STOCK_SQL, type StockRow } from '@/lib/stock';

export const dynamic = 'force-dynamic';

const TABS = ['sell', 'stock', 'receive', 'moves'] as const;
type Move = { moved_at: string; item: string; size: string | null; qty: number; kind: string; note: string | null; moved_by: string; invoice_id: number | null; number: string | null; child: string | null; goods_receipt_id: number | null };
type Grn = { id: number; number: string; received_on: string; supplier: string; delivery_ref: string | null; received_by: string; lines: number; units: number; value: number; pr: string | null };
const CATEGORY: Record<string, string> = { uniform: 'Uniforms', book: 'Books', other: 'Other' };

export default async function Stock({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string; err?: string }> }) {
  const user = await guard('stock');
  const sp = await searchParams;
  const tab = pickTab(sp.tab, TABS);
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const items = await q<StockRow>(`${STOCK_SQL} where i.entity_id = $1 and i.active order by i.category desc, i.name, i.size`, [entity.id]);
  const sold = await q<{ total: number; n: number }>(
    "select coalesce(sum(total), 0)::bigint as total, count(*) as n from invoice where entity_id = $1 and kind = 'shop'", [entity.id]);
  const low = items.filter((i) => i.on_hand <= i.reorder_level);
  const label = (i: StockRow) => `${i.name}${i.size ? ` (${i.size})` : ''}`;
  const canSeeInvoice = user.role !== 'admin';

  const kids = tab === 'sell' ? await q<{ id: number; name: string; code: string; class_name: string }>(
    `select c.id, c.name, c.code, coalesce(cy.class_name, 'not a student') as class_name
       from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.entity_id = $1 and c.exit_date is null and (cy.child_id is not null or c.external) order by c.external, cy.class_name, c.name`, [entity.id, year.id]) : [];
  const moves = tab === 'moves' ? await q<Move>(
    `select m.moved_at, i.name as item, i.size, m.qty, m.kind, m.note, m.moved_by, m.invoice_id, inv.number, c.name as child, m.goods_receipt_id
       from stock_movement m join stock_item i on i.id = m.item_id
       left join invoice inv on inv.id = m.invoice_id left join child c on c.id = inv.child_id
      where m.entity_id = $1 order by m.id desc limit 60`, [entity.id]) : [];
  const grns = tab === 'receive' ? await q<Grn>(
    `select g.id, g.number, g.received_on, g.supplier, g.delivery_ref, g.received_by, p.number as pr,
            (select count(*) from goods_receipt_line l where l.goods_receipt_id = g.id) as lines,
            (select coalesce(sum(l.qty), 0) from goods_receipt_line l where l.goods_receipt_id = g.id) as units,
            (select coalesce(sum(l.qty * l.unit_cost), 0)::bigint from goods_receipt_line l where l.goods_receipt_id = g.id) as value
       from goods_receipt g left join purchase_request p on p.id = g.purchase_request_id where g.entity_id = $1 order by g.id desc limit 30`, [entity.id]) : [];
  const requests = tab === 'receive' ? await q<{ id: number; number: string; description: string; supplier: string | null }>(
    "select id, number, description, supplier from purchase_request where entity_id = $1 and status in ('approved', 'purchased') order by id desc limit 30", [entity.id]) : [];
  const rules = await rulesFor(await getDb(), entity.id);

  return (
    <>
      <h1>Shop and stock</h1>
      <p className="sub">School {entity.code} · uniforms, books and other items sold to families</p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}

      <div className="cards">
        <div className="card"><div className="k">Items</div><div className="v">{items.length}</div><div className="n">sizes counted separately</div></div>
        <div className="card"><div className="k">Low or out</div><div className="v">{low.length}</div><div className="n">at or under the reorder level</div></div>
        <div className="card"><div className="k">Stock at selling price</div><div className="v">{fmt(items.reduce((s, i) => s + i.on_hand * i.price, 0))}</div><div className="n">THB on the shelf</div></div>
        <div className="card"><div className="k">Sold</div><div className="v">{fmt(sold[0].total)}</div><div className="n">{sold[0].n} shop invoices</div></div>
      </div>

      <Tabs base="/stock" current={tab} tabs={[
        { key: 'sell', label: 'Sell' }, { key: 'stock', label: 'Stock', count: low.length || null }, { key: 'receive', label: 'Goods received' }, { key: 'moves', label: 'Movements' },
      ]} />

      {tab === 'sell' && (
        <form action={sellAction} className="form wide">
          <fieldset>
            <legend>1. Who is buying</legend>
            <label>Child
              <select name="childId" defaultValue="" required>
                <option value="" disabled>Choose the child</option>
                {kids.map((k) => <option key={k.id} value={k.id}>{k.class_name} · {k.name} ({k.code})</option>)}
              </select>
            </label>
          </fieldset>
          <fieldset>
            <legend>2. Items from stock</legend>
            <LineItems items={items.map((i) => ({ id: i.id, label: `${label(i)} · THB ${fmt(i.price)} · ${i.on_hand} in stock`, disabled: i.on_hand === 0 }))} />
          </fieldset>
          <fieldset>
            <legend>3. Anything else on the same invoice (optional)</legend>
            {[1, 2].map((n) => (
              <div className="row" key={n} style={{ marginBottom: 6, flexWrap: 'nowrap' }}>
                <input type="text" name="otherDesc" style={{ flex: 1, minWidth: 0 }} placeholder={n === 1 ? 'e.g. Replacement pick-up card' : 'Another line (optional)'} aria-label={`Other line ${n}`} />
                <input type="text" name="otherAmount" style={{ width: 110 }} placeholder="THB" aria-label={`Other amount ${n}`} />
              </div>
            ))}
            <p className="hint" style={{ margin: 0 }}>For things that are not counted as stock. Nothing comes off the shelf for these lines.</p>
          </fieldset>
          <div>
            <button className="btn">Create invoice and take from stock</button>{' '}
            <span className="muted small">The sale becomes an invoice with a QR code, paid and receipted like tuition.</span>
          </div>
        </form>
      )}

      {tab === 'stock' && (
        <>
          {low.length > 0 && (
            <div className="panel">
              <h2>Reorder now</h2>
              <div className="row">{low.map((i) => <span key={i.id} className={`pill ${i.on_hand === 0 ? 'bad' : 'warn'}`}>{label(i)}: {i.on_hand} left</span>)}</div>
            </div>
          )}
          <div className="panel scroll">
            <h2>Stock</h2>
            <table>
              <thead><tr><th>Code</th><th>Item</th><th>Size</th><th className="num">Price</th><th className="num">Last cost</th><th className="num">In stock</th><th className="num">Reorder at</th><th /></tr></thead>
              <tbody>
                {(['uniform', 'book', 'other'] as const).flatMap((cat) => [
                  <tr className="group" key={cat}><td colSpan={8}>{CATEGORY[cat]}</td></tr>,
                  ...items.filter((i) => i.category === cat).map((i) => (
                    <tr key={i.id}>
                      <td className="muted">{i.sku}</td><td>{i.name}</td><td>{i.size ?? ''}</td><td className="num">{fmt(i.price)}</td><td className="num">{i.cost ? fmt(i.cost) : ''}</td>
                      <td className="num">{i.on_hand}</td><td className="num">{i.reorder_level}</td>
                      <td>{i.on_hand === 0 ? <span className="pill bad">out</span> : i.on_hand <= i.reorder_level ? <span className="pill warn">low</span> : ''}</td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
          <div className="pair">
            <div className="panel">
              <h2>Correct a count</h2>
              <form action={stockMoveAction} className="form">
                <label>Item
                  <select name="itemId" defaultValue="" required>
                    <option value="" disabled>Item to correct</option>
                    {items.map((i) => <option key={i.id} value={i.id}>{label(i)} · {i.on_hand} now</option>)}
                  </select>
                </label>
                <div className="fields">
                  <label>Change, plus or minus<input type="text" name="qty" placeholder="-1" required /></label>
                  <label>Reason<input type="text" name="note" placeholder="e.g. stock count, damaged" required /></label>
                </div>
                <div><button className="btn ghost">Adjust</button> <span className="muted small">A delivery is recorded under Goods received, not here.</span></div>
              </form>
            </div>
            <div className="panel">
              <h2>Add an item</h2>
              <form action={addStockItemAction} className="form">
                <div className="fields">
                  <label>Code<input type="text" name="sku" placeholder="UNI-CARD" required /></label>
                  <label>Name<input type="text" name="name" required /></label>
                  <label>Category<select name="category">{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label>Size, if any<input type="text" name="size" /></label>
                  <label>Selling price (THB)<input type="text" name="price" required /></label>
                  <label>Reorder at<input type="text" name="reorderLevel" defaultValue={rules.reorderLevel} /></label>
                </div>
                <div><button className="btn ghost">Add item</button></div>
              </form>
            </div>
          </div>
        </>
      )}

      {tab === 'receive' && (
        <>
          <form action={receiveGoodsAction} className="form wide">
            <h2 style={{ margin: 0 }}>Record a delivery (goods received note)</h2>
            <fieldset>
              <legend>1. The delivery</legend>
              <div className="fields">
                <label>Supplier<input type="text" name="supplier" required /></label>
                <label>Supplier&apos;s delivery note or invoice no.<input type="text" name="deliveryRef" /></label>
                <label>Date received<input type="date" name="receivedOn" defaultValue={today} required /></label>
                <label>Against purchase request
                  <select name="purchaseRequestId" defaultValue="">
                    <option value="">None</option>
                    {requests.map((r) => <option key={r.id} value={r.id}>{r.number} · {r.description}</option>)}
                  </select>
                </label>
              </div>
            </fieldset>
            <fieldset>
              <legend>2. What arrived</legend>
              <LineItems withCost firstLabel="Item received" items={items.map((i) => ({ id: i.id, label: `${label(i)} · ${i.on_hand} in stock` }))} />
              <p className="hint" style={{ margin: '8px 0 0' }}>Unit cost is what the school paid for one, before selling. A new item is added first under Stock.</p>
            </fieldset>
            <label>Note<input type="text" name="note" placeholder="e.g. two boxes damaged, supplier to replace" /></label>
            <div><button className="btn">Record and add to stock</button> <span className="muted small">Opens the note, ready to print and sign.</span></div>
          </form>

          <div className="panel scroll" style={{ marginTop: 20 }}>
            <h2>Goods received notes</h2>
            {grns.length === 0 ? <p className="muted">None yet. Opening stock was loaded without a note.</p> : (
              <table>
                <thead><tr><th>Note</th><th>Received</th><th>Supplier</th><th>Their reference</th><th>Purchase request</th><th className="num">Lines</th><th className="num">Units</th><th className="num">Cost (THB)</th><th>By</th></tr></thead>
                <tbody>
                  {grns.map((g) => (
                    <tr key={g.id}>
                      <td><Link href={`/print/grn/${g.id}`}>{g.number}</Link></td><td>{g.received_on}</td><td>{g.supplier}</td><td className="muted">{g.delivery_ref ?? ''}</td><td>{g.pr ?? ''}</td>
                      <td className="num">{g.lines}</td><td className="num">{g.units}</td><td className="num">{g.value ? fmt(g.value) : ''}</td><td className="muted">{g.received_by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'moves' && (
        <div className="panel scroll">
          <h2>Latest movements</h2>
          <table>
            <thead><tr><th>When</th><th>Item</th><th className="num">Change</th><th>Type</th><th>Detail</th><th>By</th></tr></thead>
            <tbody>
              {moves.map((m, i) => (
                <tr key={i}>
                  <td>{m.moved_at.slice(0, 16)}</td><td>{m.item}{m.size ? ` (${m.size})` : ''}</td>
                  <td className="num">{m.qty > 0 ? `+${m.qty}` : m.qty}</td>
                  <td><span className={`pill ${m.kind === 'sale' ? 'good' : m.kind === 'receive' ? 'info' : 'warn'}`}>{m.kind === 'receive' ? 'delivery' : m.kind}</span></td>
                  <td className="muted">
                    {m.invoice_id ? <>{canSeeInvoice ? <Link href={`/invoices/${m.invoice_id}`}>{m.number}</Link> : m.number} · {m.child}</>
                      : m.goods_receipt_id ? <Link href={`/print/grn/${m.goods_receipt_id}`}>{m.note}</Link> : m.note ?? ''}
                  </td>
                  <td className="muted">{m.moved_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
