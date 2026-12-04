import Link from 'next/link';
import { guard } from '@/lib/auth';
import { eventsFor } from '@/lib/calendar';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { addDays } from '@/lib/money';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Kid = { id: number; name: string; nickname: string | null; code: string; class_name: string | null; present: number; marked: number; today: string | null };
type Inv = { id: number; number: string; kind: string; child: string; total: number; paid: number; due_date: string };

export default async function MyFamily() {
  const user = await guard('family');
  const today = await demoToday();
  const family = await one<{ name: string; address: string | null }>('select name, address from family where id = $1', [user.family_id]);
  const kids = await q<Kid>(
    `select c.id, c.name, c.nickname, c.code,
            (select cy.class_name from child_year cy where cy.child_id = c.id and cy.status = 'active' order by cy.year_id limit 1) as class_name,
            (select count(*) from student_attendance a where a.child_id = c.id and a.status in ('present', 'late')) as present,
            (select count(*) from student_attendance a where a.child_id = c.id) as marked,
            (select a.status from student_attendance a where a.child_id = c.id and a.att_date = $2::date) as today
       from child c where c.family_id = $1 order by c.id`, [user.family_id, today]);
  const invoices = await q<Inv>(
    `select i.id, i.number, i.kind, c.name as child, i.total, i.due_date,
            coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)::bigint as paid
       from invoice i join child c on c.id = i.child_id where i.family_id = $1 order by i.id desc`, [user.family_id]);
  const coming = (await eventsFor(await getDb(), user, (await currentEntity()).id, (await currentYear()).id, today, addDays(today, 60))).slice(0, 6);
  const owed = invoices.reduce((s, i) => s + i.total - i.paid, 0);

  return (
    <>
      <h1>{family.name}</h1>
      <p className="sub">This is the parent&apos;s view. In the real system it opens from LINE.</p>

      <div className="cards">
        {kids.map((k) => (
          <Link key={k.id} href={`/children/${k.id}`} className="card" style={{ color: 'inherit', textDecoration: 'none' }}>
            <div className="k">{k.class_name ?? 'not enrolled'} · {k.code}</div>
            <div className="v" style={{ fontSize: 19 }}>{k.name}</div>
            <div className="n">
              {k.today ? `Today: ${k.today}` : 'Register not taken yet today'}{k.marked ? ` · present ${k.present} of ${k.marked} days` : ''}
            </div>
          </Link>
        ))}
        <div className="card"><div className="k">To pay</div><div className="v">{fmt(owed)}</div><div className="n">THB across {invoices.filter((i) => i.total > i.paid).length} invoices</div></div>
      </div>

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Coming up</h2><Link href="/calendar" className="btn small ghost">Calendar</Link></div>
        {coming.length === 0 ? <p className="muted">Nothing in the next two months.</p> : coming.map((e, i) => (
          <div key={i} className="row" style={{ padding: '5px 0' }}>
            <span className="muted" style={{ minWidth: 92 }}>{e.start_date}</span><strong>{e.title}</strong><span className="muted small">{e.who}{e.closes_school ? ' · school closed' : ''}</span>
          </div>
        ))}
      </div>

      <div className="panel scroll">
        <h2>Invoices</h2>
        {invoices.length === 0 ? <p className="muted">No invoices yet.</p> : (
          <table>
            <thead><tr><th>Invoice</th><th>Child</th><th>For</th><th>Due</th><th className="num">Total</th><th className="num">To pay</th><th /></tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td>{i.number}</td><td>{i.child}</td>
                  <td>{i.kind === 'term' ? 'Tuition and fees' : i.kind === 'club' ? 'Clubs' : 'Shop'}</td>
                  <td>{i.due_date}</td><td className="num">{fmt(i.total)}</td><td className="num">{fmt(i.total - i.paid)}</td>
                  <td><Link href={`/invoices/${i.id}`} className={`btn small ${i.total > i.paid ? '' : 'ghost'}`}>{i.total > i.paid ? 'Pay by QR' : 'View receipt'}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
