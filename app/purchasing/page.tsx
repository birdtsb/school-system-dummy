import Link from 'next/link';
import { createPrAction, markPurchasedAction, pettyCashAction } from '../ops-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { rulesFor } from '@/lib/settings';
import { fmt } from '@/lib/money';
import { CATEGORIES, pettyCashBalance } from '@/lib/purchasing';

export const dynamic = 'force-dynamic';

type Pr = {
  id: number; number: string; requested_by: string; requested_by_id: number | null; requested_on: string; category: string; description: string; supplier: string | null;
  amount: number; needed_by: string | null; status: string; actual_amount: number | null; paid_from: string | null; purchased_on: string | null; needs_role: string; decided_by: string | null; decision_note: string | null;
};
type Txn = { id: number; txn_date: string; kind: string; amount: number; category: string | null; description: string; recorded_by: string; replenish_id: number | null };

const STATUS: Record<string, [string, string]> = { pending: ['warn', 'waiting for approval'], approved: ['info', 'approved, to buy'], rejected: ['bad', 'rejected'], purchased: ['good', 'bought'] };

export default async function Purchasing({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string; err?: string }> }) {
  const user = await guard('purchasing');
  const { msg, err, tab: tabParam } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const money = ['owner', 'director', 'finance'].includes(user.role);
  const tab = money ? pickTab(tabParam, ['requests', 'new', 'cash'] as const) : pickTab(tabParam, ['requests', 'new'] as const);

  // Office roles see every request in the school; everyone else sees their own.
  const requests = await q<Pr>(
    `select p.*, a.needs_role, a.decided_by, a.decision_note from purchase_request p left join approval_request a on a.id = p.approval_id
      where p.entity_id = $1 and ($2::boolean or p.requested_by_id = $3) order by p.id desc`, [entity.id, money || user.role === 'admin', user.id]);
  const cash = await pettyCashBalance(await getDb(), entity.id);
  const rules = await rulesFor(await getDb(), entity.id);
  const txns = money ? await q<Txn>('select * from petty_cash_txn where entity_id = $1 order by id desc limit 20', [entity.id]) : [];
  const spend = money ? await q<{ category: string; total: number; n: number }>(
    `select category, sum(amount)::bigint as total, count(*) as n from (
       select category, actual_amount as amount from purchase_request where entity_id = $1 and status = 'purchased' and paid_from = 'bank' and to_char(purchased_on, 'YYYY-MM') = $2
       union all
       select category, -amount from petty_cash_txn where entity_id = $1 and kind = 'out' and to_char(txn_date, 'YYYY-MM') = $2) x
      group by category order by 2 desc`, [entity.id, today.slice(0, 7)]) : [];
  const unclaimed = txns.filter((t) => t.kind === 'out' && !t.replenish_id).reduce((s, t) => s - t.amount, 0);

  return (
    <>
      <h1>Purchasing</h1>
      <p className="sub">School {entity.code} · purchase requests and petty cash</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <Tabs base="/purchasing" current={tab} tabs={[
        { key: 'requests', label: money || user.role === 'admin' ? 'Requests' : 'My requests', count: requests.filter((r) => r.status === 'approved').length || null },
        { key: 'new', label: 'Ask to buy something' },
        ...(money ? [{ key: 'cash', label: 'Petty cash' }] : []),
      ]} />

      {tab === 'new' && (
        <form action={createPrAction} className="form wide">
          <fieldset>
            <legend>1. What is needed</legend>
            <div className="fields">
              <label>Category<select name="category">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label>Needed by<input type="date" name="neededBy" /></label>
            </div>
            <label style={{ marginTop: 12 }}>What is to be bought, and why<input type="text" name="description" required /></label>
          </fieldset>
          <fieldset>
            <legend>2. Cost and supplier</legend>
            <div className="fields">
              <label>Expected cost (THB)<input type="text" name="amount" required /></label>
              <label>Supplier, if known<input type="text" name="supplier" /></label>
            </div>
            <p className="hint" style={{ margin: '8px 0 0' }}>A director approves up to THB {fmt(rules.directorPurchaseLimit)}; above that it goes to the owner. Nobody approves their own request.</p>
          </fieldset>
          <div><button className="btn">Send for approval</button></div>
        </form>
      )}

      {tab === 'requests' && (
      <div className="panel scroll">
        <h2>{money || user.role === 'admin' ? 'All requests' : 'My requests'}</h2>
        {requests.length === 0 ? <p className="muted">None yet.</p> : (
          <table>
            <thead><tr><th>Request</th><th>By</th><th>Category</th><th className="num">Expected</th><th className="num">Paid</th><th>Status</th>{money && <th>Record the purchase</th>}</tr></thead>
            <tbody>
              {requests.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.number}</strong><div>{p.description}</div><div className="muted small">{p.supplier ?? 'no supplier named'}{p.needed_by ? ` · needed by ${p.needed_by}` : ''}</div></td>
                  <td>{p.requested_by}<div className="muted small">{p.requested_on}</div></td>
                  <td>{p.category}</td><td className="num">{fmt(p.amount)}</td>
                  <td className="num">{p.actual_amount ? fmt(p.actual_amount) : ''}{p.paid_from && <div className="muted small">{p.paid_from === 'bank' ? 'bank' : 'petty cash'}</div>}</td>
                  <td>
                    <span className={`pill ${STATUS[p.status][0]}`}>{STATUS[p.status][1]}</span>
                    {p.status === 'pending' && <div className="muted small">needs {p.needs_role === 'owner' ? 'the owner' : 'a director'}</div>}
                    {p.decided_by && <div className="muted small">{p.decided_by}{p.decision_note ? `: ${p.decision_note}` : ''}</div>}
                  </td>
                  {money && (
                    <td>
                      {p.status === 'approved' && (
                        <form action={markPurchasedAction} className="row">
                          <input type="hidden" name="requestId" value={p.id} />
                          <input type="text" name="actual" className="date" style={{ width: 100 }} defaultValue={(p.amount / 100).toFixed(2)} aria-label="Amount paid" />
                          <select name="paidFrom" className="pick"><option value="bank">Bank</option><option value="petty_cash">Petty cash</option></select>
                          <input type="text" name="receiptRef" className="date" style={{ width: 120 }} placeholder="Receipt no." />
                          <button className="btn small">Bought</button>
                        </form>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {money && <p className="muted small" style={{ marginBottom: 0 }}>Requests are decided under <Link href="/approvals">Approvals</Link>. Goods that go into shop stock are received under <Link href="/stock?tab=receive">Shop and stock</Link>.</p>}
      </div>
      )}

      {money && tab === 'cash' && (
        <>
          <div className="grid2">
            <div className="panel">
              <h2>Petty cash</h2>
              <div className="cards" style={{ marginBottom: 12 }}>
                <div className="card"><div className="k">In the box</div><div className="v">{fmt(cash.balance)}</div><div className="n">of a THB {fmt(cash.float)} float</div></div>
                <div className="card"><div className="k">Spent, not yet topped up</div><div className="v">{fmt(unclaimed)}</div><div className="n">vouchers to claim</div></div>
              </div>
              {cash.float === 0 ? (
                <form action={pettyCashAction} className="row">
                  <input type="hidden" name="what" value="float" />
                  <input type="text" name="amount" className="date" style={{ width: 120 }} placeholder="Float in THB" required />
                  <button className="btn">Set the float</button>
                </form>
              ) : (
                <>
                  <form action={pettyCashAction}>
                    <input type="hidden" name="what" value="out" />
                    <div className="row" style={{ marginBottom: 8 }}>
                      <input type="text" name="amount" className="date" style={{ width: 100 }} placeholder="THB" required aria-label="Amount" />
                      <select name="category" className="pick">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
                    </div>
                    <div className="row">
                      <input type="text" name="description" className="reason" placeholder="What it was for" required />
                      <button className="btn ghost">Record expense</button>
                    </div>
                  </form>
                  <form action={pettyCashAction} style={{ marginTop: 10 }}>
                    <input type="hidden" name="what" value="replenish" />
                    <button className="btn" disabled={cash.balance >= cash.float}>Top up to the float{cash.balance < cash.float ? ` (THB ${fmt(cash.float - cash.balance)})` : ''}</button>
                  </form>
                </>
              )}
              <p className="muted small" style={{ marginBottom: 0 }}>Up to THB {fmt(rules.pettyCashLimit)} can be paid straight from petty cash. Anything larger needs a purchase request first.</p>
            </div>
            <div className="panel scroll">
              <h2>Spending in {today.slice(0, 7)}</h2>
              {spend.length === 0 ? <p className="muted">Nothing bought this month.</p> : (
                <table>
                  <thead><tr><th>Category</th><th className="num">Purchases</th><th className="num">THB</th></tr></thead>
                  <tbody>{spend.map((s) => <tr key={s.category}><td>{s.category}</td><td className="num">{s.n}</td><td className="num">{fmt(s.total)}</td></tr>)}</tbody>
                  <tfoot><tr><td colSpan={2}>Total</td><td className="num">{fmt(spend.reduce((s, x) => s + x.total, 0))}</td></tr></tfoot>
                </table>
              )}
            </div>
          </div>
          <div className="panel scroll" style={{ marginTop: 20 }}>
            <h2>Petty cash book</h2>
            <table>
              <thead><tr><th>Date</th><th>What</th><th>Category</th><th>By</th><th className="num">THB</th><th /></tr></thead>
              <tbody>
                {txns.map((t) => (
                  <tr key={t.id}>
                    <td>{t.txn_date}</td><td>{t.description}</td><td>{t.category ?? ''}</td><td className="muted">{t.recorded_by}</td>
                    <td className="num">{t.amount > 0 ? '+' : ''}{fmt(t.amount)}</td>
                    <td>{t.kind === 'out' ? (t.replenish_id ? <span className="pill good">reimbursed</span> : <span className="pill warn">to claim</span>) : <span className="pill info">{t.kind === 'float' ? 'float' : 'top-up'}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
