import Link from 'next/link';
import { WEEKDAYS } from '@/lib/club-rules';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { q } from '@/lib/db';
import { addDays } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Row = { id: number; session_date: string; status: string; club: string; weekday: number; start_time: string; end_time: string; room: string; instructor: string; expected: number };

export default async function MySessions() {
  const user = await guard('club_attendance');
  const entity = await currentEntity();
  const today = await demoToday();
  // A teacher or instructor sees the sessions of slots they teach; everyone else sees the whole school's.
  const mine = user.role === 'teacher' || user.role === 'instructor';
  const rows = await q<Row>(
    `select x.id, x.session_date, x.status, c.name as club, sl.weekday, sl.start_time, sl.end_time, sl.room, i.name as instructor,
            (select count(*) from club_enrolment e where e.slot_id = sl.id and e.status in ('enrolled', 'swapped_out', 'withdrawn')
                and e.start_date <= x.session_date and (e.end_date is null or e.end_date >= x.session_date)) as expected
       from club_session x join club_slot sl on sl.id = x.slot_id join club c on c.id = sl.club_id join instructor i on i.id = sl.instructor_id
      where x.entity_id = $1 and x.session_date between $2::date and $3::date
        and (not $4::boolean or i.id = $5 or i.staff_id = $6)
      order by x.session_date, sl.start_time`,
    [entity.id, addDays(today, -14), addDays(today, 14), mine, user.instructor_id ?? -1, user.staff_id ?? -1]);
  const upcoming = rows.filter((r) => r.session_date >= today && r.status === 'scheduled');
  const missing = rows.filter((r) => r.session_date < today && r.status === 'scheduled');
  const done = rows.filter((r) => r.status !== 'scheduled').reverse();

  const Table = ({ list, action }: { list: Row[]; action: string }) => (
    <table>
      <thead><tr><th>Date</th><th>Time</th><th>Club</th><th>Room</th>{!mine && <th>Instructor</th>}<th className="num">Students</th><th /></tr></thead>
      <tbody>
        {list.map((r) => (
          <tr key={r.id}>
            <td>{WEEKDAYS[r.weekday].slice(0, 3)} {r.session_date}</td><td>{r.start_time}–{r.end_time}</td><td>{r.club}</td><td>{r.room}</td>
            {!mine && <td>{r.instructor}</td>}<td className="num">{r.expected}</td>
            <td><Link href={`/clubs/sessions/${r.id}`} className="btn small">{action}</Link></td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <>
      <h1>{mine ? 'My club sessions' : 'Club sessions'}</h1>
      <p className="sub">School {entity.code} · two weeks either side of {today}. Term starts 2027-05-17, so set the date into the term to see sessions.</p>
      {rows.length === 0 && <div className="panel">No sessions in this window.</div>}
      {missing.length > 0 && <div className="panel scroll"><h2>Attendance not yet taken ({missing.length})</h2><Table list={missing} action="Take attendance" /></div>}
      {upcoming.length > 0 && <div className="panel scroll"><h2>Coming up</h2><Table list={upcoming} action="Open" /></div>}
      {done.length > 0 && <div className="panel scroll"><h2>Done</h2><Table list={done} action="View" /></div>}
    </>
  );
}
