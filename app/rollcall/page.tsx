import Link from 'next/link';
import { redirect } from 'next/navigation';
import { rollCallClasses } from '@/lib/access';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function RollCallHome({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const user = await guard('rollcall');
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const { date: dateParam } = await searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam ?? '') ? dateParam! : today;

  const classes = await rollCallClasses(user, entity.id, year.id, date);
  if (user.role === 'teacher' && classes.length === 1) redirect(`/rollcall/${classes[0].id}?date=${date}`);
  const done = await q<{ class_id: number; submitted_at: string; submitted_by: string; present: number; total: number }>(
    `select r.class_id, r.submitted_at, r.submitted_by,
            (select count(*) from student_attendance a where a.class_id = r.class_id and a.att_date = r.att_date and a.status in ('present', 'late')) as present,
            (select count(*) from student_attendance a where a.class_id = r.class_id and a.att_date = r.att_date) as total
       from roll_call r join class cl on cl.id = r.class_id where cl.entity_id = $1 and r.att_date = $2::date`, [entity.id, date]);

  return (
    <>
      <h1>Roll call</h1>
      <p className="sub">School {entity.code} · {year.name}</p>
      <form className="row" style={{ marginBottom: 16 }}>
        <input type="date" name="date" className="date" defaultValue={date} />
        <button className="btn ghost">Show this day</button>
      </form>
      {classes.length === 0 ? <div className="panel">You have no class to take the register for.</div> : (
        <div className="tiles">
          {classes.map((c) => {
            const d = done.find((x) => x.class_id === c.id);
            return (
              <Link key={c.id} href={`/rollcall/${c.id}?date=${date}`} className="tile">
                <div className="tile-name">{c.name}</div>
                <div className="tile-blurb">{c.teacher ?? 'No homeroom teacher'}{c.covering ? ' · you are covering today' : ''}</div>
                {d ? <span className="pill good">{d.present} of {d.total} in · {d.submitted_at.slice(11, 16)}</span> : <span className="pill warn">not taken</span>}
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
