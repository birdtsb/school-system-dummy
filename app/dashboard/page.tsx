import Link from 'next/link';
import { guard } from '@/lib/auth';
import { advanceDays, resetDemo, runInvoices, setDemoDate, simulateDay } from '../actions';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { one, q } from '@/lib/db';
import { CHANNEL_LABEL } from '@/lib/collection';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Totals = { invoices: number; invoiced: number; collected: number; outstanding: number; overdue: number; overdue_n: number };

export default async function Dashboard() {
  const user = await guard('dashboard');
  const entity = await currentEntity();
  const today = await demoToday();
  const year = await currentYear();

  const t = await one<Totals>(
    `with x as (
       select i.id, i.total, invoice_paid(i.id) as settled, invoice_overdue(i.id, $2::date) as overdue,
              coalesce((select sum(a.amount) from payment_allocation a join payment p on p.id = a.payment_id
                         where a.invoice_id = i.id and p.channel not in ('credit_note', 'family_credit')), 0)::bigint as paid
         from invoice i join term t on t.id = i.term_id and t.year_id = $3 where i.entity_id = $1)
     select count(*) as invoices,
            coalesce(sum(total), 0)::bigint as invoiced,
            coalesce(sum(paid), 0)::bigint as collected,
            coalesce(sum(total - settled), 0)::bigint as outstanding,
            coalesce(sum(overdue), 0)::bigint as overdue,
            count(*) filter (where overdue > 0) as overdue_n
       from x`, [entity.id, today, year.id]);
  const unidentified = await one<{ amount: number; n: number }>(
    `select coalesce(sum(amount), 0)::bigint as amount, count(*) as n
       from bank_statement_line where entity_id = $1 and classification = 'unmatched'`, [entity.id]);
  const credit = await one<{ amount: number }>(
    'select coalesce(sum(amount), 0)::bigint as amount from family_credit where entity_id = $1', [entity.id]);
  const terms = await q<{ id: number; name: string; due_date: string; invoices: number; children: number }>(
    `select t.id, t.name, t.due_date,
            (select count(*) from invoice i where i.term_id = t.id and i.entity_id = $1 and i.kind = 'term') as invoices,
            (select count(*) from child_year cy where cy.entity_id = $1 and cy.year_id = t.year_id and cy.status = 'active' and cy.joined_date <= t.end_date) as children
       from term t where t.year_id = $2 order by t.seq`, [entity.id, year.id]);
  const classes = await q<{ name: string; capacity: number; enrolled: number }>(
    `select cl.name, cl.capacity, count(e.id) as enrolled
       from class cl left join enrolment e on e.class_id = cl.id and e.status = 'active'
      where cl.entity_id = $1 and cl.year_id = $2 group by cl.id, cl.name, cl.capacity, cl.level_id order by cl.level_id, cl.name`, [entity.id, year.id]);
  const channels = await q<{ channel: string; n: number; amount: number }>(
    `select channel, count(*) as n, sum(amount)::bigint as amount from payment where entity_id = $1 and channel not in ('credit_note', 'family_credit') group by channel order by 3 desc`, [entity.id]);

  const outstanding = t.outstanding;

  return (
    <>
      <h1>{entity.name_en} <span className="pill info">{year.name}</span></h1>
      <p className="sub">
        {entity.name_th} · Tax ID {entity.tax_id} · Account {entity.bank_account}
      </p>

      <div className="cards">
        <div className="card"><div className="k">Invoiced</div><div className="v">{fmt(t.invoiced)}</div><div className="n">{t.invoices} invoices</div></div>
        <div className="card"><div className="k">Collected</div><div className="v">{fmt(t.collected)}</div><div className="n">{t.invoiced ? Math.round((t.collected / t.invoiced) * 100) : 0}% of invoiced</div></div>
        <div className="card"><div className="k">Outstanding</div><div className="v">{fmt(outstanding)}</div><div className="n"><Link href="/reports/ar">AR ageing</Link></div></div>
        <div className="card"><div className="k">Overdue</div><div className="v">{fmt(t.overdue)}</div><div className="n">{t.overdue_n} invoices past due</div></div>
        <div className="card"><div className="k">Unidentified receipts</div><div className="v">{fmt(unidentified.amount)}</div><div className="n">{unidentified.n} credits · <Link href="/collection">resolve</Link></div></div>
        <div className="card"><div className="k">Family credit</div><div className="v">{fmt(credit.amount)}</div><div className="n">overpayments held</div></div>
      </div>

      <div className="panel">
        <h2>Walk through the dummy</h2>
        <ol className="steps">
          <li>
            <strong>Work an enquiry.</strong> Record a prospective family and their questionnaire, book a visit, then start registration with their details already filled in.
            <div className="row" style={{ marginTop: 6 }}>
              <Link href="/crm" className="btn ghost">CRM</Link>
              <Link href="/crm/new" className="btn ghost">Record an enquiry</Link>
            </div>
          </li>
          <li>
            <strong>Register a new child.</strong> Fill the parent form, then accept and place the child from the review queue. The first invoice follows from the placement.
            <div className="row" style={{ marginTop: 6 }}>
              <Link href="/register" className="btn">Open the parent form</Link>
              <Link href="/applications" className="btn ghost">Review queue</Link>
            </div>
          </li>
          <li>
            <strong>Issue {year.name} invoices.</strong> One per child per term, from the price list and the billing rules.
            <div className="row" style={{ marginTop: 6 }}>
              {terms.map((term) => (
                <form action={runInvoices} key={term.id}>
                  <input type="hidden" name="termId" value={term.id} />
                  <button className={`btn ${term.invoices >= term.children ? 'ghost' : ''}`} disabled={term.invoices >= term.children}>
                    {term.invoices >= term.children ? `${term.name} issued (${term.invoices})` : `Issue ${term.name} invoices`}
                  </button>
                </form>
              ))}
              <span className="muted small">{year.name} Term 1 is due {terms[0]?.due_date}</span>
            </div>
          </li>
          <li>
            <strong>Receive a day of bank files.</strong> A made-up bill-payment report and bank statement arrive: QR payments, a part payment, an overpayment, plain transfers, interest and a stray.
            <div className="row" style={{ marginTop: 6 }}>
              <form action={simulateDay}><button className="btn">Simulate a bank day</button></form>
            </div>
          </li>
          <li>
            <strong>Move a child, then roll the year.</strong> Open any child to move them to another class with history. At year end, progression moves every child up a level into next year&apos;s classes.
            <div className="row" style={{ marginTop: 6 }}>
              <Link href="/children" className="btn ghost">Children</Link>
              <Link href="/progression" className="btn ghost">Year-end progression</Link>
            </div>
          </li>
          <li>
            <strong>Run the after-school clubs.</strong> Time slots with a seat limit and an instructor, sign-up with a waitlist, slot swaps, attendance, club invoices and instructor pay.
            <div className="row" style={{ marginTop: 6 }}>
              <Link href="/clubs" className="btn ghost">Clubs</Link>
              <Link href="/clubs/pay" className="btn ghost">Instructor pay</Link>
            </div>
          </li>
          <li>
            <strong>Move the calendar.</strong> Push the date past the due date to see overdue invoices and reminder stages.
            <div className="row" style={{ marginTop: 6 }}>
              <form action={advanceDays}><input type="hidden" name="days" value="7" /><button className="btn ghost">+7 days</button></form>
              <form action={advanceDays}><input type="hidden" name="days" value="30" /><button className="btn ghost">+30 days</button></form>
              <form action={setDemoDate} className="row">
                <input type="date" name="date" defaultValue={today} className="date" />
                <button className="btn ghost">Set date</button>
              </form>
              <form action={resetDemo}><button className="btn danger">Reset all dummy data</button></form>
            </div>
          </li>
        </ol>
      </div>

      <div className="grid2">
        <div className="panel">
          <h2>Class fill, {year.name}</h2>
          <div className="scroll">
            <table>
              <thead><tr><th>Class</th><th className="num">Enrolled</th><th className="num">Capacity</th><th>Fill</th></tr></thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td className="num">{c.enrolled}</td>
                    <td className="num">{c.capacity}</td>
                    <td><div className="bar"><span style={{ width: `${Math.min(100, (c.enrolled / c.capacity) * 100)}%` }} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel">
          <h2>Collected by channel</h2>
          {channels.length === 0 ? <p className="muted">No payments yet.</p> : (
            <div className="scroll">
              <table>
                <thead><tr><th>Channel</th><th className="num">Payments</th><th className="num">Amount (THB)</th></tr></thead>
                <tbody>
                  {channels.map((c) => (
                    <tr key={c.channel}><td>{CHANNEL_LABEL[c.channel] ?? c.channel}</td><td className="num">{c.n}</td><td className="num">{fmt(c.amount)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
