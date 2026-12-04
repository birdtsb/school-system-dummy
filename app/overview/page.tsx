import Link from 'next/link';
import { setEntity } from '../actions';
import { canSeeEntity, guard } from '@/lib/auth';
import { currentYear, demoToday, entities } from '@/lib/context';
import { getDb, one } from '@/lib/db';
import { payrollInput } from '@/lib/hr';
import { fmt } from '@/lib/money';
import { coverNeeded } from '@/lib/roster';
import { addDays } from '@/lib/money';

export const dynamic = 'force-dynamic';

type M = Record<string, number>;

async function measure(entityId: number, yearId: number, today: string): Promise<M> {
  const month = today.slice(0, 7);
  const m = await one<M>(
    `select
       (select count(*) from child_year cy where cy.entity_id = $1 and cy.year_id = $2 and cy.status = 'active') as students,
       (select coalesce(sum(capacity), 0) from class where entity_id = $1 and year_id = $2)::int as seats,
       (select count(*) from application where entity_id = $1 and status = 'submitted') as applications,
       (select count(*) from lead where entity_id = $1 and stage not in ('applied', 'enrolled', 'lost')) as enquiries,
       (select count(*) from lead where entity_id = $1 and stage not in ('applied', 'enrolled', 'lost') and next_follow_up <= $3::date) as followups,
       (select count(*) from lead where entity_id = $1) as leads,
       (select count(*) from lead where entity_id = $1 and stage in ('applied', 'enrolled')) as converted,
       (select count(*) from student_attendance where entity_id = $1 and att_date = $3::date and status in ('present', 'late')) as in_school,
       (select count(*) from student_attendance where entity_id = $1 and att_date = $3::date) as marked,
       (select count(*) from class cl where cl.entity_id = $1 and cl.year_id = $2 and not exists (select 1 from roll_call r where r.class_id = cl.id and r.att_date = $3::date)) as registers_missing,
       (select count(*) from staff where entity_id = $1 and active) as staff,
       (select count(*) from leave_request where entity_id = $1 and status = 'approved' and $3::date between start_date and end_date) as on_leave,
       (select count(*) from leave_request where entity_id = $1 and status = 'pending') as leave_pending,
       (select coalesce(sum(i.total), 0) from invoice i join term t on t.id = i.term_id where i.entity_id = $1 and t.year_id = $2)::bigint as invoiced,
       (select coalesce(sum(a.amount), 0) from payment_allocation a join payment p on p.id = a.payment_id join invoice i on i.id = a.invoice_id join term t on t.id = i.term_id
         where i.entity_id = $1 and t.year_id = $2 and p.channel not in ('credit_note', 'family_credit'))::bigint as received,
       (select coalesce(sum(c.total), 0) from credit_note c join invoice i on i.id = c.invoice_id join term t on t.id = i.term_id where c.entity_id = $1 and t.year_id = $2)::bigint as credit_notes,
       (select coalesce(sum(i.total - invoice_paid(i.id)), 0) from invoice i join term t on t.id = i.term_id where i.entity_id = $1 and t.year_id = $2)::bigint as outstanding,
       (select coalesce(sum(invoice_overdue(i.id, $3::date)), 0) from invoice i join term t on t.id = i.term_id where i.entity_id = $1 and t.year_id = $2)::bigint as overdue,
       (select count(*) from instalment_plan where entity_id = $1 and status = 'active') as plans,
       (select coalesce(sum(amount), 0) from bank_statement_line where entity_id = $1 and classification = 'unmatched')::bigint as unidentified,
       (select coalesce(sum(amount), 0) from family_credit where entity_id = $1)::bigint as family_credit,
       (select coalesce(sum(p.amount), 0) from payment p where p.entity_id = $1 and p.channel in ('cash', 'card') and not exists (select 1 from statement_match x where x.payment_id = p.id))::bigint as unbanked,
       (select count(*) from club_enrolment e where e.entity_id = $1 and e.status = 'enrolled') as club_places,
       (select coalesce(sum(i.total), 0) from invoice i where i.entity_id = $1 and i.kind = 'club')::bigint as club_invoiced,
       (select coalesce(sum(i.total), 0) from invoice i where i.entity_id = $1 and i.kind = 'shop')::bigint as shop_sales,
       (select count(*) from stock_item s where s.entity_id = $1 and (select coalesce(sum(qty), 0) from stock_movement mv where mv.item_id = s.id) <= s.reorder_level) as low_stock,
       (select count(*) from approval_request where entity_id = $1 and status = 'pending') as approvals,
       (select coalesce(sum(amount), 0) from petty_cash_txn where entity_id = $1)::bigint as petty_cash,
       (select coalesce(sum(actual_amount), 0) from purchase_request where entity_id = $1 and status = 'purchased' and paid_from = 'bank' and to_char(purchased_on, 'YYYY-MM') = $4)::bigint
         - (select coalesce(sum(amount), 0) from petty_cash_txn where entity_id = $1 and kind = 'out' and to_char(txn_date, 'YYYY-MM') = $4)::bigint as spent`,
    [entityId, yearId, today, month]);
  const db = await getDb();
  m.payroll = (await payrollInput(entityId, month)).reduce((s, r) => s + r.total, 0);
  m.cover_gaps = (await coverNeeded(db, entityId, yearId, today, addDays(today, 14))).filter((c) => !c.cover).length;
  return m;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : 'n/a');

export default async function Overview() {
  const user = await guard('overview');
  const year = await currentYear();
  const today = await demoToday();
  const schools = (await entities()).filter((e) => canSeeEntity(user, e.id));
  const data = await Promise.all(schools.map((s) => measure(s.id, year.id, today)));
  const both = schools.length > 1;
  const sum = (k: string) => data.reduce((s, d) => s + d[k], 0);

  // label, how to show one school's figure, how to show the total (or null when a total means nothing)
  type RowDef = [string, (d: M) => string, (() => string) | null];
  const money = (k: string): RowDef[1] => (d) => fmt(d[k]);
  const count = (k: string): RowDef[1] => (d) => String(d[k]);
  const sections: [string, RowDef[]][] = [
    ['Students and admissions', [
      ['Students enrolled', count('students'), () => String(sum('students'))],
      ['Seats filled', (d) => `${pct(d.students, d.seats)} of ${d.seats}`, () => `${pct(sum('students'), sum('seats'))} of ${sum('seats')}`],
      ['In school today', (d) => (d.marked ? `${d.in_school} (${pct(d.in_school, d.marked)})` : 'no registers yet'), () => (sum('marked') ? `${sum('in_school')} (${pct(sum('in_school'), sum('marked'))})` : 'no registers yet')],
      ['Open enquiries', count('enquiries'), () => String(sum('enquiries'))],
      ['Enquiries that reached registration', (d) => pct(d.converted, d.leads), () => pct(sum('converted'), sum('leads'))],
      ['Applications to review', count('applications'), () => String(sum('applications'))],
    ]],
    [`Money, ${year.name} (THB)`, [
      ['Invoiced', money('invoiced'), () => fmt(sum('invoiced'))],
      ['Money received', (d) => `${fmt(d.received)} (${pct(d.received, d.invoiced - d.credit_notes)})`, () => `${fmt(sum('received'))} (${pct(sum('received'), sum('invoiced') - sum('credit_notes'))})`],
      ['Credit notes', money('credit_notes'), () => fmt(sum('credit_notes'))],
      ['Outstanding', money('outstanding'), () => fmt(sum('outstanding'))],
      ['Of which overdue', money('overdue'), () => fmt(sum('overdue'))],
      ['Families on an instalment plan', count('plans'), () => String(sum('plans'))],
      ['Unidentified bank receipts', money('unidentified'), () => fmt(sum('unidentified'))],
      ['Counter takings not yet banked', money('unbanked'), () => fmt(sum('unbanked'))],
      ['Family credit held', money('family_credit'), () => fmt(sum('family_credit'))],
    ]],
    ['Clubs and shop (THB)', [
      ['Club places taken', count('club_places'), () => String(sum('club_places'))],
      ['Club fees invoiced', money('club_invoiced'), () => fmt(sum('club_invoiced'))],
      ['Shop sales', money('shop_sales'), () => fmt(sum('shop_sales'))],
      ['Shop items low or out', count('low_stock'), () => String(sum('low_stock'))],
    ]],
    [`People and spending, ${today.slice(0, 7)} (THB)`, [
      ['Staff', count('staff'), () => String(sum('staff'))],
      ['On leave today', count('on_leave'), () => String(sum('on_leave'))],
      ['Payroll input this month', money('payroll'), () => fmt(sum('payroll'))],
      ['Bought this month', money('spent'), () => fmt(sum('spent'))],
      ['Petty cash in the box', money('petty_cash'), () => fmt(sum('petty_cash'))],
    ]],
  ];
  const attention: [string, string, string, string][] = [
    ['approvals', 'request waiting for approval', 'requests waiting for approval', '/approvals'],
    ['applications', 'application to review', 'applications to review', '/applications'],
    ['followups', 'enquiry follow-up due', 'enquiry follow-ups due', '/crm'],
    ['registers_missing', 'class register not taken today', 'class registers not taken today', '/attendance'],
    ['leave_pending', 'leave request to decide', 'leave requests to decide', '/hr'],
    ['cover_gaps', 'day without cover in the next two weeks', 'days without cover in the next two weeks', '/roster'],
    ['low_stock', 'shop item low or out', 'shop items low or out', '/stock'],
  ];

  return (
    <>
      <h1>Overview <span className="pill info">{year.name}</span></h1>
      <p className="sub">{both ? 'Both schools side by side' : schools[0].name_en} · as at {today}</p>

      <div className="grid2">
        {schools.map((s, i) => {
          const items = attention.filter(([k]) => data[i][k] > 0);
          const late = data[i].overdue;
          return (
            <div className="panel" key={s.id}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h2 style={{ margin: 0 }}>School {s.code}: needs attention</h2>
                {both && <form action={setEntity}><button className="btn small ghost" name="entity" value={s.id}>Work in School {s.code}</button></form>}
              </div>
              {items.length === 0 && !late ? <p className="muted">Nothing is waiting.</p> : (
                <ul style={{ margin: '10px 0 0', paddingLeft: 18 }}>
                  {late > 0 && <li><strong>THB {fmt(late)}</strong> overdue · <Link href="/reports/ar">AR ageing</Link></li>}
                  {items.map(([k, one, many, href]) => <li key={k}><strong>{data[i][k]}</strong> {data[i][k] === 1 ? one : many} · <Link href={href}>open</Link></li>)}
                </ul>
              )}
              {both && <p className="muted small" style={{ marginBottom: 0 }}>Links open the school you are working in, shown at the top right.</p>}
            </div>
          );
        })}
      </div>

      <div className="panel scroll" style={{ marginTop: 20 }}>
        <table>
          <thead><tr><th>Measure</th>{schools.map((s) => <th className="num" key={s.id}>School {s.code}</th>)}{both && <th className="num">Both</th>}</tr></thead>
          <tbody>
            {sections.flatMap(([title, rows]) => [
              <tr className="group" key={title}><td colSpan={schools.length + (both ? 2 : 1)}>{title}</td></tr>,
              ...rows.map(([label, one, total]) => (
                <tr key={label}><td>{label}</td>{data.map((d, i) => <td className="num" key={i}>{one(d)}</td>)}{both && <td className="num">{total ? total() : ''}</td>}</tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
    </>
  );
}
