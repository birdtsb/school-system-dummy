import Link from 'next/link';
import { notFound } from 'next/navigation';
import { registerInstructorAction } from '../../../ops-actions';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { leaveBalances } from '@/lib/hr';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Staff = { id: number; code: string; name: string; position: string; kind: string; start_date: string; base_salary: number; contribution_scheme: string; phone: string | null; email: string | null; homeroom: string | null };

export default async function StaffPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string }> }) {
  await guard('hr');
  const { id } = await params;
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const s = await one<Staff>(
    `select s.*, (select string_agg(cl.name || ' (' || y.name || ')', ', ') from class cl join academic_year y on y.id = cl.year_id where cl.homeroom_staff_id = s.id) as homeroom
       from staff s where s.id = $1 and s.entity_id = $2`, [Number(id), entity.id]);
  if (!s) notFound();

  const balances = await leaveBalances(await getDb(), s.id, today.slice(0, 4));
  const leave = await q<{ type: string; start_date: string; end_date: string; days: number; status: string; reason: string }>(
    `select t.name as type, r.start_date, r.end_date, r.days::float as days, r.status, r.reason
       from leave_request r join leave_type t on t.id = r.leave_type_id where r.staff_id = $1 order by r.start_date desc`, [s.id]);
  const days = await q<{ work_date: string; check_in: string | null; check_out: string | null; status: string }>(
    "select work_date, check_in, check_out, status from staff_attendance where staff_id = $1 and to_char(work_date, 'YYYY-MM') = $2 order by work_date desc", [s.id, today.slice(0, 7)]);
  const instructor = await one<{ id: number; rate_per_session: number; slots: number; taught: number }>(
    `select i.id, i.rate_per_session,
            (select count(*) from club_slot sl where sl.instructor_id = i.id) as slots,
            (select count(*) from club_session x where x.instructor_id = i.id and x.status = 'held' and x.instructor_present) as taught
       from instructor i where i.staff_id = $1 and i.active`, [s.id]);

  return (
    <>
      <p className="small"><Link href="/hr">← HR</Link></p>
      <h1>{s.name} <span className="muted small">{s.code}</span></h1>
      <p className="sub">{s.position} · {entity.name_en}</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="grid2">
        <div className="panel">
          <h2>Record</h2>
          <dl className="kv">
            <dt>Type</dt><dd>{s.kind}</dd>
            <dt>Started</dt><dd>{s.start_date}</dd>
            <dt>Base salary</dt><dd>THB {fmt(s.base_salary)} a month</dd>
            <dt>Contributions</dt><dd>{s.contribution_scheme}</dd>
            <dt>Phone</dt><dd>{s.phone ?? 'none'}</dd>
            <dt>Email</dt><dd>{s.email ?? 'none'}</dd>
            <dt>Homeroom</dt><dd>{s.homeroom ?? 'none'}</dd>
          </dl>
        </div>
        <div className="panel">
          <h2>Club teaching</h2>
          {instructor ? (
            <dl className="kv">
              <dt>Status</dt><dd><span className="pill good">registered club instructor</span></dd>
              <dt>Pay per session</dt><dd>THB {fmt(instructor.rate_per_session)}</dd>
              <dt>Time slots</dt><dd>{instructor.slots} <Link href="/clubs">see Clubs</Link></dd>
              <dt>Sessions taught</dt><dd>{instructor.taught}</dd>
            </dl>
          ) : <p className="muted" style={{ marginTop: 0 }}>Not registered to teach clubs.</p>}
          <form action={registerInstructorAction} className="row" style={{ marginTop: 12 }}>
            <input type="hidden" name="staffId" value={s.id} />
            <input type="text" name="rate" className="date" style={{ width: 110 }} defaultValue={instructor ? instructor.rate_per_session / 100 : 400} aria-label="Pay per session in THB" />
            <span className="muted small">THB per session</span>
            <button className="btn ghost">{instructor ? 'Update rate' : 'Register as club instructor'}</button>
          </form>
          <p className="muted small" style={{ marginBottom: 0 }}>Once registered, this person can be chosen for a club time slot, and their club pay appears on the payroll input sheet.</p>
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="panel scroll">
          <h2>Leave in {today.slice(0, 4)}</h2>
          <table>
            <thead><tr><th>Type</th><th className="num">Allowance</th><th className="num">Taken</th><th className="num">Pending</th><th className="num">Left</th></tr></thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.leave_type_id}>
                  <td>{b.name} {!b.paid && <span className="pill warn">unpaid</span>}</td>
                  <td className="num">{b.allowance || 'no limit'}</td><td className="num">{b.approved}</td><td className="num">{b.pending || ''}</td>
                  <td className="num">{b.allowance ? b.allowance - b.approved - b.pending : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {leave.length > 0 && (
            <table style={{ marginTop: 14 }}>
              <thead><tr><th>Leave</th><th>From</th><th>To</th><th className="num">Days</th><th>Status</th></tr></thead>
              <tbody>{leave.map((l, i) => <tr key={i}><td>{l.type}<div className="muted small">{l.reason}</div></td><td>{l.start_date}</td><td>{l.end_date}</td><td className="num">{l.days}</td><td>{l.status}</td></tr>)}</tbody>
            </table>
          )}
        </div>
        <div className="panel scroll">
          <h2>Attendance in {today.slice(0, 7)}</h2>
          {days.length === 0 ? <p className="muted">No clock-ins recorded this month.</p> : (
            <table>
              <thead><tr><th>Date</th><th>In</th><th>Out</th><th>Status</th></tr></thead>
              <tbody>{days.map((d) => <tr key={d.work_date}><td>{d.work_date}</td><td>{d.check_in ?? ''}</td><td>{d.check_out ?? ''}</td><td><span className={`pill ${d.status === 'present' ? 'good' : d.status === 'late' ? 'warn' : 'bad'}`}>{d.status === 'present' ? 'on time' : d.status}</span></td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
