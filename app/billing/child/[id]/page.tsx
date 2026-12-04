import Link from 'next/link';
import { notFound } from 'next/navigation';
import { addChargeAction, issueBundleAction, removeChargeAction, saveChildBillingAction } from '../../../billing-actions';
import { guard } from '@/lib/auth';
import { previewTermInvoice } from '@/lib/collection';
import { currentEntity, currentYear } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

export default async function ChildBilling({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ term?: string; msg?: string; err?: string }> }) {
  await guard('billing_setup');
  const { id } = await params;
  const sp = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const terms = await q<{ id: number; name: string }>('select id, name from term where year_id = $1 order by seq', [year.id]);
  const term = terms.find((t) => t.id === Number(sp.term)) ?? terms[0];
  const child = await one<{ id: number; name: string; code: string; family_id: number; family: string; class_name: string | null; level_id: number | null; level: string | null }>(
    `select c.id, c.name, c.code, c.family_id, f.name as family, cy.class_name, cy.level_id, l.name as level
       from child c join family f on f.id = c.family_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = $3 and cy.status = 'active' left join level l on l.id = cy.level_id
      where c.id = $1 and c.entity_id = $2`, [Number(id), entity.id, year.id]);
  if (!child) notFound();

  const issued = await one<{ id: number; number: string; total: number }>("select id, number, total from invoice where child_id = $1 and term_id = $2 and kind = 'term'", [child.id, term.id]);
  const preview = issued ? null : await previewTermInvoice(entity.id, term.id, child.id);
  const items = child.level_id ? await q<{ id: number; name: string; type: string; amount: number; excluded: string | null; chosen: boolean }>(
    `select f.id, f.name, f.type, p.amount,
            (select x.reason from fee_exclusion x where x.child_id = $1 and x.term_id = $2 and x.fee_item_id = f.id) as excluded,
            exists (select 1 from fee_assignment a where a.child_id = $1 and a.fee_item_id = f.id) as chosen
       from price_list p join fee_item f on f.id = p.fee_item_id
      where p.entity_id = $3 and p.year_id = $4 and p.level_id = $5 and p.amount > 0 order by f.id`, [child.id, term.id, entity.id, year.id, child.level_id]) : [];
  const charges = await q<{ id: number; description: string; amount: number; created_by: string }>(
    "select id, description, amount, created_by from fee_charge where child_id = $1 and term_id = $2 and scope = 'child' and active order by id", [child.id, term.id]);
  const here = `/billing/child/${child.id}?term=${term.id}`;
  const locked = Boolean(issued);

  return (
    <>
      <p className="small"><Link href={`/billing?tab=issue&term=${term.id}`}>← Preview and issue</Link> · <Link href={`/families/${child.family_id}`}>Family account</Link> · <Link href={`/children/${child.id}`}>Student record</Link></p>
      <h1>{child.name} <span className="muted small">{child.code}</span></h1>
      <p className="sub">{child.class_name ? `${child.class_name} (${child.level})` : `not enrolled in ${year.name}`} · {child.family} · this child&apos;s own bill for {term.name}</p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}
      <div className="row" style={{ marginBottom: 14 }}>
        {terms.map((t) => <Link key={t.id} href={`/billing/child/${child.id}?term=${t.id}`} className={`btn small ${t.id === term.id ? '' : 'ghost'}`}>{t.name}</Link>)}
      </div>

      {issued && (
        <div className="panel">
          <span className="pill good">invoice issued</span> <Link href={`/invoices/${issued.id}`}>{issued.number}</Link> for THB {fmt(issued.total)}.
          The set-up below is locked for this term; a change now is made with a credit note or a further charge on the next invoice.
        </div>
      )}

      <div className="pair">
        <form action={saveChildBillingAction} className="panel">
          <input type="hidden" name="childId" value={child.id} /><input type="hidden" name="termId" value={term.id} />
          <h2>Items from the price list</h2>
          {items.length === 0 ? <p className="muted">No price list applies: the child has no class this year.</p> : (
            <table>
              <thead><tr><th>Item</th><th className="num">Price</th><th>This child</th></tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td>{i.name}{i.excluded && <div className="muted small">left off: {i.excluded}</div>}</td>
                    <td className="num">{fmt(i.amount)}</td>
                    <td>
                      {i.type === 'optional'
                        ? <label className="row" style={{ gap: 6 }}><input type="checkbox" name="optional" value={i.id} defaultChecked={i.chosen} disabled={locked} /> family chose it</label>
                        : <label className="row" style={{ gap: 6 }}><input type="checkbox" name="exclude" value={i.id} defaultChecked={Boolean(i.excluded)} disabled={locked} /> leave off{i.type === 'one_off' ? ' (first invoice only)' : ''}</label>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!locked && items.length > 0 && (
            <div className="row" style={{ marginTop: 12 }}>
              <input type="text" name="reason" className="reason" placeholder="Reason, if an item is left off" />
              <button className="btn">Save</button>
            </div>
          )}
        </form>

        <div className="panel">
          <h2>Charges for this child only</h2>
          {charges.length === 0 ? <p className="muted">None.</p> : (
            <table>
              <tbody>
                {charges.map((c) => (
                  <tr key={c.id}>
                    <td>{c.description}<div className="muted small">{c.created_by}</div></td><td className="num">{fmt(c.amount)}</td>
                    <td>{!locked && <form action={removeChargeAction}><input type="hidden" name="chargeId" value={c.id} /><input type="hidden" name="returnTo" value={here} /><button className="btn small ghost">Remove</button></form>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!locked && (
            <form action={addChargeAction} className="row" style={{ marginTop: 12 }}>
              <input type="hidden" name="termId" value={term.id} /><input type="hidden" name="target" value={`child:${child.id}`} /><input type="hidden" name="returnTo" value={here} />
              <input type="text" name="description" className="reason" placeholder="On the invoice as" required />
              <input type="text" name="amount" className="date" style={{ width: 100 }} placeholder="THB" required aria-label="Amount in THB" />
              <button className="btn ghost">Add</button>
            </form>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>A minus amount is an allowance. Discounts that need approval are on the family account.</p>
        </div>
      </div>

      {preview && (
        <div className="panel scroll" style={{ marginTop: 20 }}>
          <h2>What the invoice will say</h2>
          <table>
            <thead><tr><th>Item</th><th className="num">Charged</th><th className="num">Discount</th><th className="num">Net (THB)</th></tr></thead>
            <tbody>
              {preview.lines.map((l, i) => (
                <tr key={i}><td>{l.description}{l.discountReason && <span className="muted small"> · {l.discountReason}</span>}</td><td className="num">{fmt(l.gross)}</td><td className="num">{l.discount ? fmt(-l.discount) : ''}</td><td className="num">{fmt(l.net)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={3}>Total</td><td className="num">{fmt(preview.total)}</td></tr></tfoot>
          </table>
          <form action={issueBundleAction} className="row" style={{ marginTop: 12 }}>
            <input type="hidden" name="termId" value={term.id} /><input type="hidden" name="childId" value={child.id} />
            <button className="btn">Issue this child&apos;s invoice now</button>
            <span className="muted small">Or leave it to be issued with the class.</span>
          </form>
        </div>
      )}
      {!preview && !issued && <div className="panel" style={{ marginTop: 20 }}>Nothing to bill for this term: the child has no class place in {year.name}.</div>}
    </>
  );
}
