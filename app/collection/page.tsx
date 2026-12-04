import Link from 'next/link';
import { guard } from '@/lib/auth';
import { matchLine, nonReceipt, simulateDay } from '../actions';
import { matchCounterDepositAction } from '../finance-actions';
import { unbankedTakings } from '@/lib/finance';
import { currentEntity } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Line = { id: number; txn_at: string; amount: number; description: string };
type Suggestion = { id: number; number: string; child: string; due: number };
type Control = { credits: number; receipts: number; unidentified: number; non_receipt: number; lines: number; fees: number };
type Recent = { txn_at: string; amount: number; description: string; classification: string; method: string | null; receipt: string | null; note: string | null };

export default async function Collection({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const user = await guard('billing');
  const { msg } = await searchParams;
  const entity = await currentEntity();

  const queue = await q<Line>(
    `select id, txn_at, amount, description from bank_statement_line
      where entity_id = $1 and classification = 'unmatched' order by txn_at`, [entity.id]);
  const open = await q<Suggestion>(
    `select * from (
       select i.id, i.number, c.name as child,
              i.total - coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)::bigint as due
         from invoice i join child c on c.id = i.child_id where i.entity_id = $1) x
      where due > 0`, [entity.id]);
  const control = await one<Control>(
    `select count(*) as lines,
            coalesce(sum(amount), 0)::bigint as credits,
            coalesce(sum(fee), 0)::bigint as fees,
            coalesce(sum(amount) filter (where classification = 'receipt'), 0)::bigint as receipts,
            coalesce(sum(amount) filter (where classification = 'unmatched'), 0)::bigint as unidentified,
            coalesce(sum(amount) filter (where classification = 'non_receipt'), 0)::bigint as non_receipt
       from bank_statement_line where entity_id = $1`, [entity.id]);
  const confirmed = await one<{ amount: number }>(
    `select coalesce(sum(m.amount), 0)::bigint as amount
       from statement_match m join bank_statement_line l on l.id = m.statement_line_id where l.entity_id = $1`, [entity.id]);
  const recent = await q<Recent>(
    `select l.txn_at, l.amount, l.description, l.classification, l.note, m.method, r.number as receipt
       from bank_statement_line l
       left join statement_match m on m.statement_line_id = l.id
       left join receipt r on r.payment_id = m.payment_id
      where l.entity_id = $1 and l.classification <> 'unmatched'
      order by l.id desc limit 15`, [entity.id]);

  const takings = await unbankedTakings(await getDb(), entity.id);
  const waiting = (ch: string) => takings.find((t) => t.channel === ch);
  // A card settlement arrives net of the bank's fee, so the fee is added back to compare like with like.
  const balanced = control.credits + control.fees === confirmed.amount + control.unidentified + control.non_receipt;

  return (
    <>
      <h1>Collection and reconciliation</h1>
      <p className="sub">School {entity.code} · account {entity.bank_account}. Bank files here are simulated.</p>
      {msg && <div className="msg">{msg}</div>}

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Month-end control</h2>
          <form action={simulateDay}><button className="btn">Simulate a bank day</button></form>
        </div>
        <div className="cards" style={{ margin: '12px 0 0' }}>
          <div className="card"><div className="k">Statement credits</div><div className="v">{fmt(control.credits)}</div><div className="n">{control.lines} lines</div></div>
          <div className="card"><div className="k">Confirmed payments</div><div className="v">{fmt(confirmed.amount)}</div><div className="n">matched to receipts</div></div>
          <div className="card"><div className="k">Unidentified receipts</div><div className="v">{fmt(control.unidentified)}</div><div className="n">held as liability</div></div>
          <div className="card"><div className="k">Card fees</div><div className="v">{fmt(control.fees)}</div><div className="n">kept by the bank on settlement</div></div>
          <div className="card"><div className="k">Non-receipt credits</div><div className="v">{fmt(control.non_receipt)}</div><div className="n">interest and the like</div></div>
          <div className="card">
            <div className="k">Control</div>
            <div className="v">{balanced ? <span className="pill good">balances</span> : <span className="pill bad">out of balance</span>}</div>
            <div className="n">{control.unidentified > 0 ? 'period can close once the queue is cleared or accepted' : 'nothing unidentified'}</div>
          </div>
        </div>
      </div>

      {takings.length > 0 && (
        <div className="panel">
          <h2>Counter takings not yet at the bank</h2>
          <div className="row">
            {takings.map((t) => <span key={t.channel} className="pill warn">{t.channel === 'cash' ? 'Cash' : 'Card'}: {t.n} receipts, THB {fmt(t.total)}</span>)}
            <span className="muted small">Receipts are already issued. These are matched when the deposit or card settlement shows on the statement.</span>
          </div>
        </div>
      )}

      <div className="panel scroll">
        <h2>Exception queue ({queue.length})</h2>
        {queue.length === 0 ? <p className="muted">Every statement credit is accounted for.</p> : (
          <table>
            <thead><tr><th>Time</th><th className="num">Amount</th><th>Statement description</th><th>Suggested match (exact amount)</th><th>Otherwise</th></tr></thead>
            <tbody>
              {queue.map((l) => {
                const suggestions = open.filter((s) => s.due === l.amount).slice(0, 3);
                return (
                  <tr key={l.id}>
                    <td>{l.txn_at}</td>
                    <td className="num">{fmt(l.amount)}</td>
                    <td>{l.description}</td>
                    <td>
                      {['cash', 'card'].filter((ch) => waiting(ch) && l.description.startsWith(ch === 'cash' ? 'CASH DEPOSIT' : 'CARD SETTLEMENT')).map((ch) => (
                        <form action={matchCounterDepositAction} key={ch} className="suggest">
                          <input type="hidden" name="lineId" value={l.id} /><input type="hidden" name="channel" value={ch} />
                          <button className="btn small">Match</button>
                          <span>{waiting(ch)!.n} {ch} receipts, THB {fmt(waiting(ch)!.total)}{ch === 'card' && waiting(ch)!.total > l.amount ? `, fee ${fmt(waiting(ch)!.total - l.amount)}` : ''}</span>
                        </form>
                      ))}
                      {l.description.startsWith('CASH DEPOSIT') || l.description.startsWith('CARD SETTLEMENT') ? null : suggestions.length === 0 ? <span className="muted">No open invoice for this amount</span> : suggestions.map((s) => (
                        <form action={matchLine} key={s.id} className="suggest">
                          <input type="hidden" name="lineId" value={l.id} />
                          <input type="hidden" name="invoiceId" value={s.id} />
                          <button className="btn small">Match</button>
                          <Link href={`/invoices/${s.id}`}>{s.number}</Link>
                          <span className="muted who">{s.child}</span>
                        </form>
                      ))}
                    </td>
                    <td>
                      <form action={nonReceipt} className="row">
                        <input type="hidden" name="lineId" value={l.id} />
                        <input type="text" name="note" placeholder="Reason, e.g. interest" />
                        <button className="btn small ghost">Not a receipt</button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel scroll">
        <h2>Latest accounted-for credits</h2>
        {recent.length === 0 ? <p className="muted">Nothing imported yet.</p> : (
          <table>
            <thead><tr><th>Time</th><th className="num">Amount</th><th>Statement description</th><th>Outcome</th><th>Receipt</th></tr></thead>
            <tbody>
              {recent.map((r, i) => (
                <tr key={i}>
                  <td>{r.txn_at}</td>
                  <td className="num">{fmt(r.amount)}</td>
                  <td>{r.description}</td>
                  <td>
                    {r.classification === 'non_receipt'
                      ? <span className="pill warn">not a receipt: {r.note}</span>
                      : r.method === 'reference'
                        ? <span className="pill good">auto, by reference</span>
                        : <span className="pill info">confirmed by finance</span>}
                  </td>
                  <td>{r.receipt ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
