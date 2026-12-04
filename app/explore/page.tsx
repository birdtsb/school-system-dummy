import Link from 'next/link';
import { canSeeEntity, guard } from '@/lib/auth';
import { currentYear, demoToday, entities } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

export default async function ExploreSchools() {
  const user = await guard('explore');
  const year = await currentYear();
  const today = await demoToday();
  const schools = (await entities()).filter((e) => canSeeEntity(user, e.id));
  const showMoney = user.role !== 'admin';

  const cards = [];
  for (const e of schools) {
    const s = await one<{ students: number; classes: number; capacity: number; staff: number; in_school: number; marked: number; outstanding: number; enquiries: number }>(
      `select (select count(*) from child_year cy where cy.entity_id = $1 and cy.year_id = $2 and cy.status = 'active') as students,
              (select count(*) from class where entity_id = $1 and year_id = $2) as classes,
              (select coalesce(sum(capacity), 0) from class where entity_id = $1 and year_id = $2)::int as capacity,
              (select count(*) from staff where entity_id = $1 and active) as staff,
              (select count(*) from student_attendance where entity_id = $1 and att_date = $3::date and status in ('present', 'late')) as in_school,
              (select count(*) from student_attendance where entity_id = $1 and att_date = $3::date) as marked,
              (select coalesce(sum(i.total - coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)), 0) from invoice i where i.entity_id = $1)::bigint as outstanding,
              (select count(*) from lead where entity_id = $1 and stage not in ('applied', 'enrolled', 'lost')) as enquiries`, [e.id, year.id, today]);
    const classes = await q<{ id: number; name: string; enrolled: number; capacity: number }>(
      `select cl.id, cl.name, cl.capacity, (select count(*) from enrolment en where en.class_id = cl.id and en.status = 'active') as enrolled
         from class cl where cl.entity_id = $1 and cl.year_id = $2 order by cl.level_id, cl.name`, [e.id, year.id]);
    cards.push({ e, s, classes });
  }

  return (
    <>
      <p className="small">Schools</p>
      <h1>School view <span className="pill info">{year.name}</span></h1>
      <p className="sub">Start wide and zoom in: school, then class, then student. Today is {today}.</p>
      <div className="zoom-schools">
        {cards.map(({ e, s, classes }) => (
          <Link key={e.id} href={`/explore/school/${e.id}`} className="zoom-box">
            <div className="zoom-title">School {e.code}</div>
            <div className="muted">{e.name_en}</div>
            <div className="zoom-stats">
              <div><strong>{s.students}</strong><span>students of {s.capacity} seats</span></div>
              <div><strong>{s.classes}</strong><span>classes</span></div>
              <div><strong>{s.staff}</strong><span>staff</span></div>
              <div><strong>{s.marked ? `${Math.round((s.in_school / s.marked) * 100)}%` : 'n/a'}</strong><span>in school today</span></div>
              <div><strong>{s.enquiries}</strong><span>open enquiries</span></div>
              {showMoney && <div><strong>{fmt(s.outstanding)}</strong><span>THB outstanding</span></div>}
            </div>
            <div className="zoom-mini">
              {classes.map((c) => (
                <span key={c.id} className="mini-class" title={`${c.name}: ${c.enrolled} of ${c.capacity}`}>
                  <span className="mini-fill" style={{ height: `${Math.min(100, (c.enrolled / c.capacity) * 100)}%` }} />
                  <span className="mini-name">{c.name}</span>
                </span>
              ))}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
