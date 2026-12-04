import Link from 'next/link';
import { notFound } from 'next/navigation';
import { canSeeEntity, guard } from '@/lib/auth';
import { currentYear, demoToday, entities } from '@/lib/context';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type ClassRow = { id: number; name: string; level: string; level_sort: number; capacity: number; teacher: string | null; taken: boolean };
type Dot = { class_id: number; child_id: number; name: string; status: string | null };

export default async function ExploreSchool({ params }: { params: Promise<{ id: string }> }) {
  const user = await guard('explore');
  const { id } = await params;
  const entity = (await entities()).find((e) => e.id === Number(id));
  if (!entity || !canSeeEntity(user, entity.id)) notFound();
  const year = await currentYear();
  const today = await demoToday();

  const classes = await q<ClassRow>(
    `select cl.id, cl.name, l.name as level, l.sort as level_sort, cl.capacity, st.name as teacher,
            exists (select 1 from roll_call r where r.class_id = cl.id and r.att_date = $3::date) as taken
       from class cl join level l on l.id = cl.level_id left join staff st on st.id = cl.homeroom_staff_id
      where cl.entity_id = $1 and cl.year_id = $2 order by l.sort, cl.name`, [entity.id, year.id, today]);
  const dots = await q<Dot>(
    `select e.class_id, c.id as child_id, c.name, a.status
       from enrolment e join child c on c.id = e.child_id
       left join student_attendance a on a.child_id = c.id and a.att_date = $3::date
      where e.entity_id = $1 and e.year_id = $2 and e.status = 'active' order by c.name`, [entity.id, year.id, today]);
  const levels = [...new Map(classes.map((c) => [c.level_sort, c.level])).entries()];

  return (
    <>
      <p className="small"><Link href="/explore">Schools</Link> › School {entity.code}</p>
      <h1>{entity.name_en} <span className="pill info">{year.name}</span></h1>
      <p className="sub">{dots.length} students in {classes.length} classes. Each dot is a child, coloured by today&apos;s register ({today}). Select a class to zoom in.</p>
      <div className="row small" style={{ marginBottom: 14 }}>
        <span className="dot present" /> present <span className="dot late" /> late <span className="dot absent" /> absent <span className="dot leave" /> leave <span className="dot" /> not yet marked
      </div>

      {levels.map(([sort, level]) => (
        <section key={sort} className="zoom-level">
          <h2 className="grouphead">{level}</h2>
          <div className="zoom-classes">
            {classes.filter((c) => c.level_sort === sort).map((c) => {
              const kids = dots.filter((d) => d.class_id === c.id);
              return (
                <div key={c.id} className="zoom-box">
                  <Link href={`/explore/class/${c.id}`} className="zoom-head">
                    <span className="zoom-title">{c.name}</span>
                    <span className="muted">{kids.length} of {c.capacity} · {c.teacher ?? 'no teacher'}</span>
                    {c.taken ? <span className="pill good">register in</span> : <span className="pill warn">not taken</span>}
                  </Link>
                  <div className="dots">
                    {kids.map((k) => <Link key={k.child_id} href={`/children/${k.child_id}`} className={`dot ${k.status ?? ''}`} title={`${k.name}${k.status ? `: ${k.status}` : ''}`} aria-label={k.name} />)}
                    {Array.from({ length: Math.max(0, c.capacity - kids.length) }).map((_, i) => <span key={`e${i}`} className="dot empty" title="free seat" />)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
