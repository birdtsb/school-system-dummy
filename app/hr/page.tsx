import Link from 'next/link';
import { decideLeaveAction } from '../ops-actions';
import { staffDay } from '@/lib/attendance';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Req = { id: number; staff_id: number; staff: string; type: string; paid: boolean; start_date: string; end_date: string; days: number; reason: string; status: string; decided_by: string | null };
type StaffRow = { id: number; code: string; name: string; position: string; kind: string; start_date: string; scheme: string; annual_used: number; annual_allowance: number; instructor: boolean };

export default async function Hr({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('hr');
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();

  const requests = await q<Req>(
    `select r.id, r.staff_id, s.name as staff, t.name as type, t.paid, r.start_date, r.end_date, r.days::float as days, r.reason, r.status, r.decided_by
       from leave_request r join staff s on s.id = r.staff_id join leave_type t on t.id = r.leave_type_id
      where r.entity_id = $1 order by (r.status = 'pending') desc, r.start_date desc`, [entity.id]);
  const staff = await q<StaffRow>(
    `select s.id, s.code, s.name, s.position, s.kind, s.start_date, s.contribution_scheme as scheme,
            coalesce((select sum(r.days) from leave_request r where r.staff_id = s.id and r.leave_type_id = 1 and r.status = 'approved' and to_char(r.start_date, 'YYYY') = $2), 0)::float as annual_used,
            (select days_per_year::float from leave_type where id = 1) as annual_allowance,
            exists (select 1 from instructor i where i.staff_id = s.id and i.active) as instructor
       from staff s where s.entity_id = $1 and s.active order by s.code`, [entity.id, today.slice(0, 4)]);
  const day = await staffDay(await getDb(), entity.id, today);
  const state = (id: number) => day.find((d) => d.id === id);
  const pending = requests.filter((r) => r.status === 'pending');

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>HR</h1>
        <div className="row"><Link href="/hr/payroll" className="btn small ghost">Payroll input</Link><Link href="/attendance" className="btn small ghost">Attendance today</Link></div>
      </div>
      <p className="sub">School {entity.code} · {staff.length} staff · today is {today}</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="cards">
        <div className="card"><div className="k">Teachers</div><div className="v">{staff.filter((s) => s.kind === 'teacher').length}</div><div className="n">homeroom</div></div>
        <div className="card"><div className="k">Admin and support</div><div className="v">{staff.filter((s) => s.kind !== 'teacher').length}</div><div className="n">staff</div></div>
        <div className="card"><div className="k">Leave to decide</div><div className="v">{pending.length}</div><div className="n">requests waiting</div></div>
        <div className="card"><div className="k">On leave today</div><div className="v">{day.filter((d) => d.state === 'leave').length}</div><div className="n">approved</div></div>
        <div className="card"><div className="k">Club instructors</div><div className="v">{staff.filter((s) => s.instructor).length}</div><div className="n">staff registered to teach clubs</div></div>
      </div>

      <div className="panel scroll">
        <h2>Leave requests</h2>
        {requests.length === 0 ? <p className="muted">None.</p> : (
          <table>
            <thead><tr><th>Staff</th><th>Type</th><th>From</th><th>To</th><th className="num">Days</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/hr/staff/${r.staff_id}`}>{r.staff}</Link></td>
                  <td>{r.type} {!r.paid && <span className="pill warn">unpaid</span>}</td>
                  <td>{r.start_date}</td><td>{r.end_date}</td><td className="num">{r.days}</td><td className="muted">{r.reason}</td>
                  <td>
                    {r.status === 'pending' ? <span className="pill warn">pending</span>
                      : r.status === 'approved' ? <span className="pill good">approved by {r.decided_by}</span>
                        : <span className="pill bad">{r.status}</span>}
                  </td>
                  <td>
                    {r.status === 'pending' && (
                      <form action={decideLeaveAction} className="row">
                        <input type="hidden" name="requestId" value={r.id} />
                        <button className="btn small" name="decision" value="approve" disabled={r.staff_id === user.staff_id}>Approve</button>
                        <button className="btn small danger" name="decision" value="reject" disabled={r.staff_id === user.staff_id}>Reject</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel scroll">
        <h2>Staff</h2>
        <table>
          <thead><tr><th>Code</th><th>Name</th><th>Position</th><th>Since</th><th>Contribution scheme</th><th className="num">Annual leave left</th><th>Today</th></tr></thead>
          <tbody>
            {staff.map((s) => {
              const d = state(s.id);
              return (
                <tr key={s.id}>
                  <td>{s.code}</td>
                  <td><Link href={`/hr/staff/${s.id}`}>{s.name}</Link> {s.instructor && <span className="pill info">clubs</span>}</td>
                  <td>{s.position}</td><td>{s.start_date}</td><td className="muted">{s.scheme}</td>
                  <td className="num">{s.annual_allowance - s.annual_used} of {s.annual_allowance}</td>
                  <td>
                    {d?.state === 'leave' ? <span className="pill info">{d.leave}</span>
                      : d?.state === 'present' ? <span className="pill good">in {d.check_in}</span>
                        : d?.state === 'late' ? <span className="pill warn">late {d.check_in}</span>
                          : d?.state === 'absent' ? <span className="pill bad">absent</span> : <span className="muted">not in yet</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
