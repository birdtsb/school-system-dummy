import Link from 'next/link';
import { addChargeAction, addFeeItemAction, issueBundleAction, removeChargeAction, savePricesAction } from '../billing-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { guard } from '@/lib/auth';
import { previewRun } from '@/lib/collection';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

const TABS = ['prices', 'charges', 'issue'] as const;
const TYPE: Record<string, string> = { per_term: 'every term', one_off: 'once, on the first invoice', optional: 'only if the family chose it' };

type Level = { id: number; name: string };
type Item = { id: number; name: string; type: string; proratable: boolean; declared_category: string };
type ClassRow = { id: number; name: string; level_id: number; enrolled: number; invoiced: number };
type Charge = { id: number; scope: string; who: string; description: string; amount: number; created_by: string; created_on: string; affects: number };
type Run = { id: number; run_at: string; run_by: string; scope: string; invoices: number; total: number; term: string };

export default async function Billing({ searchParams }: { searchParams: Promise<{ tab?: string; term?: string; run?: string; msg?: string; err?: string }> }) {
  await guard('billing_setup');
  const sp = await searchParams;
  const tab = pickTab(sp.tab, TABS);
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const levels = await q<Level>('select id, name from level order by sort');
  const terms = await q<{ id: number; name: string; due_date: string }>('select id, name, due_date from term where year_id = $1 order by seq', [year.id]);
  const term = terms.find((t) => t.id === Number(sp.term)) ?? terms[0];
  const classes = await q<ClassRow>(
    `select cl.id, cl.name, cl.level_id,
            (select count(*) from child_year cy where cy.class_id = cl.id and cy.status = 'active') as enrolled,
            (select count(*) from child_year cy join invoice i on i.child_id = cy.child_id and i.term_id = $3 and i.kind = 'term' where cy.class_id = cl.id and cy.status = 'active') as invoiced
       from class cl join level l on l.id = cl.level_id where cl.entity_id = $1 and cl.year_id = $2 order by l.sort, cl.name`, [entity.id, year.id, term.id]);

  const TermPicker = () => (
    <div className="row" style={{ marginBottom: 14 }}>
      {terms.map((t) => <Link key={t.id} href={`/billing?tab=${tab}&term=${t.id}`} className={`btn small ${t.id === term.id ? '' : 'ghost'}`}>{t.name}</Link>)}
      <span className="muted small">fees due {term.due_date}</span>
    </div>
  );

  // ---- prices
  const items = tab === 'prices' ? await q<Item>('select id, name, type, proratable, declared_category from fee_item order by id') : [];
  const prices = tab === 'prices' ? await q<{ level_id: number; fee_item_id: number; amount: number }>(
    'select level_id, fee_item_id, amount from price_list where entity_id = $1 and year_id = $2', [entity.id, year.id]) : [];
  const subsidy = tab === 'prices' ? await q<{ level_id: number; amount: number }>('select level_id, amount from subsidy_rate where entity_id = $1 and year_id = $2', [entity.id, year.id]) : [];
  const price = (levelId: number, itemId: number) => prices.find((p) => p.level_id === levelId && p.fee_item_id === itemId)?.amount ?? 0;

  // ---- charges
  const charges = tab === 'charges' ? await q<Charge>(
    `select c.id, c.scope, c.description, c.amount, c.created_by, c.created_on,
            coalesce(l.name, cl.name, ch.name) as who,
            (select count(*) from child_year cy where cy.entity_id = c.entity_id and cy.year_id = $3 and cy.status = 'active'
                and ((c.scope = 'level' and cy.level_id = c.level_id) or (c.scope = 'class' and cy.class_id = c.class_id) or (c.scope = 'child' and cy.child_id = c.child_id))
                and not exists (select 1 from invoice i where i.child_id = cy.child_id and i.term_id = c.term_id and i.kind = 'term')) as affects
       from fee_charge c left join level l on l.id = c.level_id left join class cl on cl.id = c.class_id left join child ch on ch.id = c.child_id
      where c.entity_id = $1 and c.term_id = $2 and c.active order by case c.scope when 'level' then 1 when 'class' then 2 else 3 end, c.id`, [entity.id, term.id, year.id]) : [];

  // ---- issue
  const preview = tab === 'issue' ? await previewRun(entity.id, term.id) : [];
  const runs = tab === 'issue' ? await q<Run>(
    `select r.id, r.run_at, r.run_by, r.scope, r.invoices, r.total, t.name as term from billing_run r join term t on t.id = r.term_id
      where r.entity_id = $1 and t.year_id = $2 order by r.id desc limit 12`, [entity.id, year.id]) : [];
  const byClass = (id: number) => preview.filter((p) => p.class_id === id);

  return (
    <>
      <h1>Bill setup and issue <span className="pill info">{year.name}</span></h1>
      <p className="sub">School {entity.code} · set prices by level, add charges by level or class, then issue in bundles · today is {today}</p>
      {sp.msg && <div className="msg">{sp.msg}{sp.run && <> · <Link href={`/print/run/${sp.run}`}>print the bundle</Link></>}</div>}
      {sp.err && <div className="err">{sp.err}</div>}
      <Tabs base={`/billing?term=${term.id}`} current={tab} tabs={[
        { key: 'prices', label: '1. Prices by level' }, { key: 'charges', label: '2. Extra charges' }, { key: 'issue', label: '3. Preview and issue', count: preview.length || null },
      ]} />

      {tab === 'prices' && (
        <>
          <form action={savePricesAction} className="panel scroll">
            <h2>Price list for {year.name}, THB per term</h2>
            <p className="muted small" style={{ marginTop: 0 }}>Every child in a level is charged these items. Leave a cell at 0 where an item is not charged.</p>
            <table>
              <thead><tr><th>Item</th><th>Charged</th>{levels.map((l) => <th key={l.id} className="num">{l.name}</th>)}</tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td><strong>{i.name}</strong>{i.declared_category === 'tuition' && <> <span className="pill info">tuition</span></>}</td>
                    <td className="muted small">{TYPE[i.type]}{i.proratable ? ' · part-term for a late start' : ''}</td>
                    {levels.map((l) => (
                      <td key={l.id} className="num"><input type="text" name={`price_${l.id}_${i.id}`} defaultValue={(price(l.id, i.id) / 100).toFixed(0)} style={{ width: 92, textAlign: 'right' }} aria-label={`${i.name}, ${l.name}`} /></td>
                    ))}
                  </tr>
                ))}
                <tr className="group"><td colSpan={2 + levels.length}>Deducted from tuition</td></tr>
                <tr>
                  <td><strong>Government subsidy</strong></td><td className="muted small">eligible children, every term</td>
                  {levels.map((l) => (
                    <td key={l.id} className="num"><input type="text" name={`subsidy_${l.id}`} defaultValue={((subsidy.find((s) => s.level_id === l.id)?.amount ?? 0) / 100).toFixed(0)} style={{ width: 92, textAlign: 'right' }} aria-label={`Subsidy, ${l.name}`} /></td>
                  ))}
                </tr>
              </tbody>
            </table>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn">Save prices</button>
              <span className="muted small">Discounts and rounding rules are under <Link href="/settings?tab=rules">Settings</Link>. Issued invoices are never changed.</span>
            </div>
          </form>
          <div className="panel">
            <h2>Add an item to the list</h2>
            <form action={addFeeItemAction} className="form wide">
              <div className="fields">
                <label>Name on the invoice<input type="text" name="name" required placeholder="e.g. Field trip fund" /></label>
                <label>Charged<select name="type"><option value="per_term">Every term</option><option value="one_off">Once, on the first invoice</option><option value="optional">Only if the family chose it</option></select></label>
                <label>Counts as<select name="category"><option value="other">Other fees</option><option value="tuition">Tuition (discounts and subsidy apply)</option></select></label>
              </div>
              <label className="check"><input type="checkbox" name="proratable" /><span>Charge part of it when a child starts after the term has begun</span></label>
              <div><button className="btn ghost">Add item</button></div>
            </form>
          </div>
        </>
      )}

      {tab === 'charges' && (
        <>
          <TermPicker />
          <div className="panel scroll">
            <h2>Extra charges for {term.name}</h2>
            <p className="muted small" style={{ marginTop: 0 }}>On top of the price list: a charge for one level, one class, or one child. A minus amount is an allowance. These are not prorated or discounted.</p>
            {charges.length === 0 ? <p className="muted">None set for this term.</p> : (
              <table>
                <thead><tr><th>For</th><th>On the invoice as</th><th className="num">THB</th><th className="num">Invoices still to issue</th><th>Added</th><th /></tr></thead>
                <tbody>
                  {charges.map((c) => (
                    <tr key={c.id}>
                      <td><span className="pill info">{c.scope}</span> {c.who}</td><td>{c.description}</td><td className="num">{fmt(c.amount)}</td>
                      <td className="num">{c.affects || <span className="muted">all issued</span>}</td>
                      <td className="muted small">{c.created_by} · {c.created_on}</td>
                      <td><form action={removeChargeAction}><input type="hidden" name="chargeId" value={c.id} /><input type="hidden" name="returnTo" value={`/billing?tab=charges&term=${term.id}`} /><button className="btn small ghost">Remove</button></form></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="panel">
            <h2>Add a charge</h2>
            <form action={addChargeAction} className="form wide">
              <input type="hidden" name="termId" value={term.id} />
              <div className="fields">
                <label>For
                  <select name="target" required defaultValue="">
                    <option value="" disabled>Choose a level or a class</option>
                    <optgroup label="A whole level">{levels.map((l) => <option key={l.id} value={`level:${l.id}`}>{l.name}</option>)}</optgroup>
                    <optgroup label="One class">{classes.map((c) => <option key={c.id} value={`class:${c.id}`}>{c.name}</option>)}</optgroup>
                  </select>
                </label>
                <label>On the invoice as<input type="text" name="description" required placeholder="e.g. Graduation gown and photo" /></label>
                <label>Amount (THB)<input type="text" name="amount" required placeholder="800" /></label>
              </div>
              <div><button className="btn">Add charge</button> <span className="muted small">For one child, open the child from the preview under step 3.</span></div>
            </form>
          </div>
        </>
      )}

      {tab === 'issue' && (
        <>
          <TermPicker />
          <form action={issueBundleAction} className="panel scroll">
            <input type="hidden" name="termId" value={term.id} />
            <h2>Choose what to issue for {term.name}</h2>
            <table>
              <thead><tr><th>Issue</th><th>Class</th><th className="num">Children</th><th className="num">Already invoiced</th><th className="num">To issue</th><th className="num">Total (THB)</th><th>Check each bill</th></tr></thead>
              <tbody>
                {levels.flatMap((l) => [
                  <tr className="group" key={`l${l.id}`}><td colSpan={7}>{l.name}</td></tr>,
                  ...classes.filter((c) => c.level_id === l.id).map((c) => {
                    const rows = byClass(c.id);
                    return (
                      <tr key={c.id}>
                        <td><input type="checkbox" name="class" value={c.id} defaultChecked={rows.length > 0} disabled={rows.length === 0} aria-label={`Issue ${c.name}`} /></td>
                        <td><strong>{c.name}</strong></td><td className="num">{c.enrolled}</td><td className="num">{c.invoiced || ''}</td>
                        <td className="num">{rows.length || <span className="muted">none</span>}</td>
                        <td className="num">{rows.length ? fmt(rows.reduce((s, r) => s + r.total, 0)) : ''}</td>
                        <td>
                          {rows.length > 0 && (
                            <details>
                              <summary className="small">{rows.length} children</summary>
                              {rows.map((r) => (
                                <div key={r.child_id} className="row small" style={{ justifyContent: 'space-between', gap: 16 }}>
                                  <Link href={`/billing/child/${r.child_id}?term=${term.id}`}>{r.name}</Link><span className="linecount">{fmt(r.total)}</span>
                                </div>
                              ))}
                            </details>
                          )}
                        </td>
                      </tr>
                    );
                  }),
                ])}
              </tbody>
              <tfoot><tr><td colSpan={4}>Everything still to issue</td><td className="num">{preview.length}</td><td className="num">{fmt(preview.reduce((s, r) => s + r.total, 0))}</td><td /></tr></tfoot>
            </table>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" disabled={preview.length === 0}>{preview.length ? 'Issue invoices for the ticked classes' : 'Every child is invoiced for this term'}</button>
              <span className="muted small">One invoice per child, each with its own QR code. Untick a class to hold it back. Open a child to change that child&apos;s bill first.</span>
            </div>
          </form>

          <div className="panel scroll">
            <h2>Bundles issued</h2>
            {runs.length === 0 ? <p className="muted">Nothing issued yet this year.</p> : (
              <table>
                <thead><tr><th>When</th><th>Term</th><th>What</th><th>By</th><th className="num">Invoices</th><th className="num">Total (THB)</th><th /></tr></thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <td>{r.run_at.slice(0, 16)}</td><td>{r.term}</td><td>{r.scope}</td><td className="muted">{r.run_by}</td>
                      <td className="num">{r.invoices}</td><td className="num">{fmt(r.total)}</td>
                      <td><Link href={`/invoices?run=${r.id}`}>List</Link> · <Link href={`/print/run/${r.id}`}>Print all</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </>
  );
}
