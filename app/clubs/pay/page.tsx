import Link from 'next/link';
import { guard } from '@/lib/auth';
import { currentEntity } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Row = { id: number; name: string; kind: string; rate: number; taught: number; absent: number; cancelled: number; upcoming: number };

export default async function InstructorPay({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await guard('payroll');
  const { month: monthParam } = await searchParams;
  const entity = await currentEntity();
  const months = (await q<{ m: string }>(
    "select distinct to_char(session_date, 'YYYY-MM') as m from club_session where entity_id = $1 order by 1", [entity.id])).map((r) => r.m);
  const withHeld = (await q<{ m: string }>(
    "select max(to_char(session_date, 'YYYY-MM')) as m from club_session where entity_id = $1 and status = 'held'", [entity.id]))[0]?.m;
  const month = months.includes(monthParam ?? '') ? monthParam! : withHeld ?? months[0];

  const rows = await q<Row>(
    `select i.id, i.name, i.kind, i.rate_per_session as rate,
            count(*) filter (where s.status = 'held' and s.instructor_present) as taught,
            count(*) filter (where s.status = 'held' and not s.instructor_present) as absent,
            count(*) filter (where s.status = 'cancelled') as cancelled,
            count(*) filter (where s.status = 'scheduled') as upcoming
       from club_session s join instructor i on i.id = s.instructor_id
      where s.entity_id = $1 and to_char(s.session_date, 'YYYY-MM') = $2
      group by i.id, i.name, i.kind, i.rate_per_session order by i.kind, i.name`, [entity.id, month]);
  const total = (kind: string) => rows.filter((r) => r.kind === kind).reduce((s, r) => s + r.taught * r.rate, 0);

  return (
    <>
      <p className="small"><Link href="/clubs">← Clubs</Link></p>
      <h1>Instructor pay <span className="pill info">{month}</span></h1>
      <p className="sub">School {entity.code} · pay follows attendance: one rate for each session the instructor is recorded as having taught</p>
      <div className="row" style={{ marginBottom: 16 }}>
        {months.map((m) => <Link key={m} href={`/clubs/pay?month=${m}`} className={`btn small ${m === month ? '' : 'ghost'}`}>{m}</Link>)}
      </div>

      <div className="cards">
        <div className="card"><div className="k">External instructors</div><div className="v">{fmt(total('external'))}</div><div className="n">to pay as an expense</div></div>
        <div className="card"><div className="k">Staff club pay</div><div className="v">{fmt(total('staff'))}</div><div className="n">to the payroll input sheet</div></div>
        <div className="card"><div className="k">Total</div><div className="v">{fmt(total('external') + total('staff'))}</div><div className="n">THB for {month}</div></div>
      </div>

      <div className="panel scroll">
        <table>
          <thead>
            <tr><th>Instructor</th><th>Type</th><th className="num">Rate per session</th><th className="num">Taught</th><th className="num">Absent</th><th className="num">Cancelled</th><th className="num">Not yet held</th><th className="num">Pay (THB)</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td>{r.kind === 'external' ? <span className="pill warn">external</span> : <span className="pill info">staff</span>}</td>
                <td className="num">{fmt(r.rate)}</td><td className="num">{r.taught}</td><td className="num">{r.absent || ''}</td>
                <td className="num">{r.cancelled || ''}</td><td className="num">{r.upcoming || ''}</td><td className="num">{fmt(r.taught * r.rate)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={7}>Total</td><td className="num">{fmt(total('external') + total('staff'))}</td></tr></tfoot>
        </table>
        <p className="muted small" style={{ marginBottom: 0 }}>
          A session counts when attendance was saved with the instructor marked as present. If a substitute taught, the substitute is paid.
          Absent and cancelled sessions pay nothing.
        </p>
      </div>
    </>
  );
}
