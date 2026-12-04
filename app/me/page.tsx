import Link from 'next/link';
import { cancelLeaveAction, clockAction, requestLeaveAction } from '../ops-actions';
import { guard } from '@/lib/auth';
import { demoToday } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { leaveBalances } from '@/lib/hr';
import { rulesFor } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export default async function Me({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('me');
  const { msg, err } = await searchParams;
  const today = await demoToday();
  if (!user.staff_id) {
    return (<><h1>My HR</h1><div className="panel">This login is not linked to a staff record, so there is nothing to show. Sign in as a teacher or an office account to try it.</div></>);
  }
  const me = await one<{ name: string; position: string; code: string }>('select name, position, code from staff where id = $1', [user.staff_id]);
  const day = await one<{ check_in: string | null; check_out: string | null; status: string }>('select check_in, check_out, status from staff_attendance where staff_id = $1 and work_date = $2::date', [user.staff_id, today]);
  const balances = await leaveBalances(await getDb(), user.staff_id, today.slice(0, 4));
  const lateAfter = (await rulesFor(await getDb(), user.entity_id ?? 1)).lateAfter;
  const requests = await q<{ id: number; type: string; start_date: string; end_date: string; days: number; status: string; reason: string; decided_by: string | null }>(
    `select r.id, t.name as type, r.start_date, r.end_date, r.days::float as days, r.status, r.reason, r.decided_by
       from leave_request r join leave_type t on t.id = r.leave_type_id where r.staff_id = $1 order by r.created_at desc, r.id desc`, [user.staff_id]);
  const myClasses = await q<{ name: string; role: string; year: string }>(
    `select cl.name, a.role, y.name as year from staff_assignment a join class cl on cl.id = a.class_id join academic_year y on y.id = cl.year_id where a.staff_id = $1 order by y.name, cl.name`, [user.staff_id]);
  const myDuties = await q<{ name: string; weekday: number; start_time: string; end_time: string; term: string }>(
    `select d.name, a.weekday, d.start_time, d.end_time, y.name || ' ' || t.name as term
       from duty_assignment a join duty d on d.id = a.duty_id join term t on t.id = d.term_id join academic_year y on y.id = t.year_id
      where a.staff_id = $1 order by t.start_date, a.weekday, d.start_time`, [user.staff_id]);
  const covering = await q<{ name: string; cover_date: string }>(
    'select cl.name, c.cover_date from class_cover c join class cl on cl.id = c.class_id where c.staff_id = $1 and c.cover_date >= $2::date order by c.cover_date', [user.staff_id, today]);
  const teaches = await one<{ n: number }>('select count(*) as n from instructor where staff_id = $1 and active', [user.staff_id]);

  return (
    <div className="register">
      <h1>{me.name}</h1>
      <p className="sub">{me.position} · {me.code} · today is {today}</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="panel">
        <h2>Today</h2>
        <div className="row">
          {!day?.check_in ? (
            <form action={clockAction}><input type="hidden" name="direction" value="in" /><button className="btn" style={{ padding: '14px 26px', fontSize: 16 }}>Clock in</button></form>
          ) : !day.check_out ? (
            <>
              <span className={`pill ${day.status === 'late' ? 'warn' : 'good'}`}>in at {day.check_in}{day.status === 'late' ? ', late' : ''}</span>
              <form action={clockAction}><input type="hidden" name="direction" value="out" /><button className="btn ghost" style={{ padding: '14px 26px', fontSize: 16 }}>Clock out</button></form>
            </>
          ) : <span className="pill good">in at {day.check_in}, out at {day.check_out}</span>}
          {teaches.n > 0 && <Link href="/clubs/mine" className="btn ghost">My club sessions</Link>}
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>A clock-in after {lateAfter} counts as late. The time is your device&apos;s real time on the demo date.</p>
      </div>

      <div className="panel">
        <h2>My roster</h2>
        <dl className="kv">
          <dt>Classes</dt><dd>{myClasses.length ? myClasses.map((c) => `${c.name} (${c.role.replace('_', '-')}, ${c.year})`).join(' · ') : 'none'}</dd>
          <dt>Duties</dt>
          <dd>{myDuties.length ? myDuties.map((d, i) => <div key={i}>{['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'][d.weekday]} {d.start_time}–{d.end_time} · {d.name} <span className="muted small">{d.term}</span></div>) : 'none'}</dd>
          {covering.length > 0 && <><dt>Covering</dt><dd>{covering.map((c) => `${c.name} on ${c.cover_date}`).join(' · ')}</dd></>}
        </dl>
        <p className="small" style={{ marginBottom: 0 }}><Link href="/calendar">School calendar</Link> · <Link href="/purchasing">Ask to buy something</Link></p>
      </div>

      <div className="panel scroll">
        <h2>Leave balance, {today.slice(0, 4)}</h2>
        <table>
          <thead><tr><th>Type</th><th className="num">Allowance</th><th className="num">Taken</th><th className="num">Pending</th><th className="num">Left</th></tr></thead>
          <tbody>
            {balances.map((b) => (
              <tr key={b.leave_type_id}>
                <td>{b.name}</td><td className="num">{b.allowance || 'no limit'}</td><td className="num">{b.approved}</td><td className="num">{b.pending || ''}</td>
                <td className="num">{b.allowance ? b.allowance - b.approved - b.pending : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h2>Request leave</h2>
        <form action={requestLeaveAction} className="form">
          <div className="fields">
            <label>Type<select name="typeId">{balances.map((b) => <option key={b.leave_type_id} value={b.leave_type_id}>{b.name}{b.paid ? '' : ' (unpaid)'}</option>)}</select></label>
            <label>First day<input type="date" name="start" defaultValue={today} required /></label>
            <label>Last day<input type="date" name="end" defaultValue={today} required /></label>
          </div>
          <label>Reason<input type="text" name="reason" required /></label>
          <div><button className="btn">Send for approval</button></div>
        </form>
      </div>

      <div className="panel scroll">
        <h2>My requests</h2>
        {requests.length === 0 ? <p className="muted">None yet.</p> : (
          <table>
            <thead><tr><th>Leave</th><th>From</th><th>To</th><th className="num">Days</th><th>Status</th><th /></tr></thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>{r.type}<div className="muted small">{r.reason}</div></td><td>{r.start_date}</td><td>{r.end_date}</td><td className="num">{r.days}</td>
                  <td><span className={`pill ${r.status === 'approved' ? 'good' : r.status === 'pending' ? 'warn' : 'bad'}`}>{r.status}{r.decided_by ? ` by ${r.decided_by}` : ''}</span></td>
                  <td>{r.status === 'pending' && <form action={cancelLeaveAction}><input type="hidden" name="requestId" value={r.id} /><button className="btn small ghost">Cancel</button></form>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
