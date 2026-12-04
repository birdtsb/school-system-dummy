import Link from 'next/link';
import { sellAction, stockMoveAction } from '../ops-actions';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { STOCK_SQL, type StockRow } from '@/lib/stock';

export const dynamic = 'force-dynamic';

type Move = { moved_at: string; item: string; size: string | null; qty: number; kind: string; note: string | null; moved_by: string; invoice_id: number | null; number: string | null; child: string | null };
const CATEGORY: Record<string, string> = { uniform: 'Uniforms', book: 'Books', other: 'Other' };

export default async function Stock({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('stock');
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const items = await q<StockRow>(`${STOCK_SQL} where i.entity_id = $1 order by i.category desc, i.name, i.size`, [entity.id]);
  const kids = await q<{ id: number; name: string; code: string; class_name: string }>(
    `select c.id, c.name, c.code, cy.class_name from child c join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.entity_id = $1 order by cy.class_name, c.name`, [entity.id, year.id]);
  const moves = await q<Move>(
    `select m.moved_at, i.name as item, i.size, m.qty, m.kind, m.note, m.moved_by, m.invoice_id, inv.number, c.name as child
       from stock_movement m join stock_item i on i.id = m.item_id
       left join invoice inv on inv.id = m.invoice_id left join child c on c.id = inv.child_id
      where m.entity_id = $1 order by m.id desc limit 15`, [entity.id]);
  const sold = await q<{ total: number; n: number }>(
    "select coalesce(sum(total), 0)::bigint as total, count(*) as n from invoice where entity_id = $1 and kind = 'shop'", [entity.id]);

  const low = items.filter((i) => i.on_hand <= i.reorder_level);
  const label = (i: StockRow) => `${i.name}${i.size ? ` (${i.size})` : ''}`;
  const canSeeInvoice = user.role !== 'admin';

  return (
    <>
      <h1>Shop and stock</h1>
      <p className="sub">School {entity.code} · uniforms, books and other items sold to families</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="cards">
        <div className="card"><div className="k">Items</div><div className="v">{items.length}</div><div className="n">sizes counted separately</div></div>
        <div className="card"><div className="k">Low or out</div><div className="v">{low.length}</div><div className="n">at or under the reorder level</div></div>
        <div className="card"><div className="k">Stock at selling price</div><div className="v">{fmt(items.reduce((s, i) => s + i.on_hand * i.price, 0))}</div><div className="n">THB on the shelf</div></div>
        <div className="card"><div className="k">Sold</div><div className="v">{fmt(sold[0].total)}</div><div className="n">{sold[0].n} shop invoices</div></div>
      </div>

      {low.length > 0 && (
        <div className="panel">
          <h2>Reorder now</h2>
          <div className="row">{low.map((i) => <span key={i.id} className={`pill ${i.on_hand === 0 ? 'bad' : 'warn'}`}>{label(i)}: {i.on_hand} left</span>)}</div>
        </div>
      )}

      <div className="grid2">
        <div className="panel">
          <h2>Sell to a family</h2>
          <form action={sellAction}>
            <select name="childId" className="pick" defaultValue="" required style={{ width: '100%', marginBottom: 10 }}>
              <option value="" disabled>Choose the child</option>
              {kids.map((k) => <option key={k.id} value={k.id}>{k.class_name} · {k.name} ({k.code})</option>)}
            </select>
            {[1, 2, 3, 4].map((n) => (
              <div className="row" key={n} style={{ marginBottom: 6 }}>
                <select name={`item${n}`} className="pick" defaultValue="" style={{ flex: 1 }} aria-label={`Item ${n}`}>
                  <option value="">{n === 1 ? 'Item' : 'Another item (optional)'}</option>
                  {items.map((i) => <option key={i.id} value={i.id} disabled={i.on_hand === 0}>{label(i)} · THB {fmt(i.price)} · {i.on_hand} in stock</option>)}
                </select>
                <input type="text" name={`qty${n}`} className="date" style={{ width: 64 }} defaultValue={n === 1 ? 1 : ''} placeholder="Qty" aria-label={`Quantity ${n}`} />
              </div>
            ))}
            <button className="btn" style={{ marginTop: 6 }}>Create invoice and take from stock</button>
          </form>
          <p className="muted small" style={{ marginBottom: 0 }}>The sale becomes an invoice with a QR code, paid and receipted like tuition.</p>
        </div>

        <div className="panel">
          <h2>Stock in, and corrections</h2>
          <form action={stockMoveAction} className="row" style={{ marginBottom: 12 }}>
            <input type="hidden" name="kind" value="receive" />
            <select name="itemId" className="pick" defaultValue="" required style={{ flex: 1 }} aria-label="Item received">
              <option value="" disabled>Item delivered</option>
              {items.map((i) => <option key={i.id} value={i.id}>{label(i)}</option>)}
            </select>
            <input type="text" name="qty" className="date" style={{ width: 64 }} placeholder="Qty" required aria-label="Quantity received" />
            <input type="text" name="note" className="reason" placeholder="Supplier or delivery note" />
            <button className="btn ghost">Receive</button>
          </form>
          <form action={stockMoveAction} className="row">
            <input type="hidden" name="kind" value="adjust" />
            <select name="itemId" className="pick" defaultValue="" required style={{ flex: 1 }} aria-label="Item to adjust">
              <option value="" disabled>Item to correct</option>
              {items.map((i) => <option key={i.id} value={i.id}>{label(i)} · {i.on_hand} now</option>)}
            </select>
            <input type="text" name="qty" className="date" style={{ width: 64 }} placeholder="+/−" required aria-label="Change in quantity" />
            <input type="text" name="note" className="reason" placeholder="Reason, e.g. stock count, damaged" required />
            <button className="btn ghost">Adjust</button>
          </form>
        </div>
      </div>

      <div className="panel scroll" style={{ marginTop: 20 }}>
        <h2>Stock</h2>
        <table>
          <thead><tr><th>SKU</th><th>Item</th><th>Size</th><th className="num">Price</th><th className="num">In stock</th><th className="num">Reorder at</th><th /></tr></thead>
          <tbody>
            {(['uniform', 'book', 'other'] as const).flatMap((cat) => [
              <tr className="group" key={cat}><td colSpan={7}>{CATEGORY[cat]}</td></tr>,
              ...items.filter((i) => i.category === cat).map((i) => (
                <tr key={i.id}>
                  <td className="muted">{i.sku}</td><td>{i.name}</td><td>{i.size ?? ''}</td><td className="num">{fmt(i.price)}</td>
                  <td className="num">{i.on_hand}</td><td className="num">{i.reorder_level}</td>
                  <td>{i.on_hand === 0 ? <span className="pill bad">out</span> : i.on_hand <= i.reorder_level ? <span className="pill warn">low</span> : ''}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>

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
                  {m.invoice_id ? <>{canSeeInvoice ? <Link href={`/invoices/${m.invoice_id}`}>{m.number}</Link> : m.number} · {m.child}</> : m.note ?? ''}
                </td>
                <td className="muted">{m.moved_by}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
