import Link from 'next/link';
import { simulateRollCallAction } from '../ops-actions';
import { isWeekend, staffDay } from '@/lib/attendance';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { addDays } from '@/lib/money';

export const dynamic = 'force-dynamic';

type ClassRow = { id: number; name: string; teacher: string | null; enrolled: number; present: number; late: number; absent: number; on_leave: number; submitted_at: string | null; submitted_by: string | null };
type Away = { child_id: number; name: string; class_name: string; status: string; note: string | null; phone: string | null };

export default async function AttendanceToday({ searchParams }: { searchParams: Promise<{ date?: string; msg?: string }> }) {
  const user = await guard('attendance');
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const { date: dateParam, msg } = await searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam ?? '') ? dateParam! : today;

  const classes = await q<ClassRow>(
    `select cl.id, cl.name, st.name as teacher,
            (select count(*) from enrolment e where e.class_id = cl.id and e.start_date <= $3::date and (e.status = 'active' or e.end_date >= $3::date)) as enrolled,
            count(a.child_id) filter (where a.status = 'present') as present, count(a.child_id) filter (where a.status = 'late') as late,
            count(a.child_id) filter (where a.status = 'absent') as absent, count(a.child_id) filter (where a.status = 'leave') as on_leave,
            r.submitted_at, r.submitted_by
       from class cl
       left join staff st on st.id = cl.homeroom_staff_id
       left join roll_call r on r.class_id = cl.id and r.att_date = $3::date
       left join student_attendance a on a.class_id = cl.id and a.att_date = $3::date
      where cl.entity_id = $1 and cl.year_id = $2
      group by cl.id, cl.name, cl.level_id, st.name, r.submitted_at, r.submitted_by order by cl.level_id, cl.name`, [entity.id, year.id, date]);
  const away = await q<Away>(
    `select c.id as child_id, c.name, cl.name as class_name, a.status, a.note,
            (select g.phone from guardian g where g.family_id = c.family_id order by g.id limit 1) as phone
       from student_attendance a join child c on c.id = a.child_id join class cl on cl.id = a.class_id
      where a.entity_id = $1 and a.att_date = $2::date and a.status <> 'present' order by a.status, cl.name, c.name`, [entity.id, date]);
  const staff = await staffDay(await getDb(), entity.id, date);

  const sum = (k: 'enrolled' | 'present' | 'late' | 'absent' | 'on_leave') => classes.reduce((s, c) => s + c[k], 0);
  const marked = sum('present') + sum('late') + sum('absent') + sum('on_leave');
  const inSchool = sum('present') + sum('late');
  const taken = classes.filter((c) => c.submitted_at).length;
  const staffCount = (s: string) => staff.filter((x) => x.state === s).length;
  const showStudents = user.role !== 'hr';

  return (
    <>
      <h1>Attendance <span className="pill info">{date}</span></h1>
      <p className="sub">School {entity.code} · {year.name}{isWeekend(date) ? ' · weekend, no school' : ''}</p>
      {msg && <div className="msg">{msg}</div>}
      <div className="row noprint" style={{ marginBottom: 16 }}>
        <Link href={`/attendance?date=${addDays(date, -1)}`} className="btn small ghost">← Day before</Link>
        <form className="row"><input type="date" name="date" className="date" defaultValue={date} /><button className="btn small ghost">Go</button></form>
        <Link href={`/attendance?date=${addDays(date, 1)}`} className="btn small ghost">Day after →</Link>
        <form action={simulateRollCallAction}>
          <input type="hidden" name="date" value={date} />
          <button className="btn small ghost">Simulate this day&apos;s registers and clock-ins</button>
        </form>
      </div>

      {showStudents && (
        <>
          <div className="cards">
            <div className="card"><div className="k">Children in school</div><div className="v">{inSchool} / {sum('enrolled')}</div><div className="n">{marked ? `${Math.round((inSchool / marked) * 100)}% of those marked` : 'no registers yet'}</div></div>
            <div className="card"><div className="k">Absent</div><div className="v">{sum('absent')}</div><div className="n">not on approved leave</div></div>
            <div className="card"><div className="k">Late</div><div className="v">{sum('late')}</div><div className="n">arrived after the bell</div></div>
            <div className="card"><div className="k">On leave</div><div className="v">{sum('on_leave')}</div><div className="n">told the school in advance</div></div>
            <div className="card"><div className="k">Registers in</div><div className="v">{taken} / {classes.length}</div><div className="n">{taken === classes.length ? 'all classes' : `${classes.length - taken} still to come`}</div></div>
          </div>

          <div className="panel scroll">
            <h2>By class</h2>
            <table>
              <thead><tr><th>Class</th><th>Teacher</th><th className="num">Enrolled</th><th className="num">Present</th><th className="num">Late</th><th className="num">Absent</th><th className="num">Leave</th><th>In school</th><th>Register</th></tr></thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.id}>
                    <td><Link href={`/explore/class/${c.id}`}>{c.name}</Link></td><td>{c.teacher ?? ''}</td>
                    <td className="num">{c.enrolled}</td><td className="num">{c.submitted_at ? c.present : ''}</td><td className="num">{c.late || ''}</td>
                    <td className="num">{c.absent || ''}</td><td className="num">{c.on_leave || ''}</td>
                    <td><div className="bar"><span style={{ width: `${c.enrolled ? Math.min(100, ((c.present + c.late) / c.enrolled) * 100) : 0}%` }} /></div></td>
                    <td>{c.submitted_at ? <span className="pill good">{c.submitted_at.slice(11, 16)} · {c.submitted_by}</span> : <span className="pill warn">not taken</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="panel scroll">
            <h2>Not in class as normal ({away.length})</h2>
            {away.length === 0 ? <p className="muted">{marked ? 'Every child marked is present.' : 'No registers taken for this day.'}</p> : (
              <table>
                <thead><tr><th>Child</th><th>Class</th><th>Status</th><th>Note</th><th>Parent phone</th></tr></thead>
                <tbody>
                  {away.map((a) => (
                    <tr key={a.child_id}>
                      <td><Link href={`/children/${a.child_id}`}>{a.name}</Link></td><td>{a.class_name}</td>
                      <td><span className={`pill ${a.status === 'absent' ? 'bad' : a.status === 'late' ? 'warn' : 'info'}`}>{a.status}</span></td>
                      <td className="muted">{a.note ?? ''}</td><td>{a.status === 'absent' ? a.phone : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      <div className="panel scroll">
        <h2>Staff</h2>
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="pill good">{staffCount('present')} on time</span><span className="pill warn">{staffCount('late')} late</span>
          <span className="pill info">{staffCount('leave')} on leave</span><span className="pill bad">{staffCount('absent')} absent</span>
          <span className="muted small">{staffCount('not in')} not clocked in yet</span>
        </div>
        <table>
          <thead><tr><th>Staff</th><th>Position</th><th>In</th><th>Out</th><th>Status</th></tr></thead>
          <tbody>
            {staff.map((s) => (
              <tr key={s.id}>
                <td>{s.name} <span className="muted small">{s.code}</span></td><td>{s.position}</td><td>{s.check_in ?? ''}</td><td>{s.check_out ?? ''}</td>
                <td>
                  {s.state === 'leave' ? <span className="pill info">{s.leave}</span>
                    : s.state === 'present' ? <span className="pill good">on time</span>
                      : s.state === 'late' ? <span className="pill warn">late</span>
                        : s.state === 'absent' ? <span className="pill bad">absent</span> : <span className="muted">not clocked in</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
