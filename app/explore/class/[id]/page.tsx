import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@/lib/apps';
import { canSeeEntity, guard } from '@/lib/auth';
import { demoToday, entities } from '@/lib/context';
import { one, q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Cls = { id: number; entity_id: number; name: string; level: string; year: string; capacity: number; teacher: string | null };
type Kid = { id: number; code: string; name: string; nickname: string | null; status: string | null; sibling_rank: number; has_medical: boolean; clubs: number; owes: number; joined: string };

export default async function ExploreClass({ params }: { params: Promise<{ id: string }> }) {
  const user = await guard('explore');
  const { id } = await params;
  const cls = await one<Cls>(
    `select cl.id, cl.entity_id, cl.name, l.name as level, y.name as year, cl.capacity, st.name as teacher
       from class cl join level l on l.id = cl.level_id join academic_year y on y.id = cl.year_id left join staff st on st.id = cl.homeroom_staff_id
      where cl.id = $1`, [Number(id)]);
  if (!cls || !canSeeEntity(user, cls.entity_id)) notFound();
  const entity = (await entities()).find((e) => e.id === cls.entity_id)!;
  const today = await demoToday();
  const showMoney = user.role !== 'admin';

  const kids = await q<Kid>(
    `select c.id, c.code, c.name, c.nickname, a.status, c.sibling_rank, c.medical_notes is not null as has_medical, e.start_date as joined,
            (select count(*) from club_enrolment ce where ce.child_id = c.id and ce.status = 'enrolled') as clubs,
            (select coalesce(sum(i.total - coalesce((select sum(pa.amount) from payment_allocation pa where pa.invoice_id = i.id), 0)), 0) from invoice i where i.child_id = c.id)::bigint as owes
       from enrolment e join child c on c.id = e.child_id
       left join student_attendance a on a.child_id = c.id and a.att_date = $2::date
      where e.class_id = $1 and e.status = 'active' order by c.name`, [cls.id, today]);
  const count = (s: string) => kids.filter((k) => k.status === s).length;
  const marked = kids.filter((k) => k.status).length;

  return (
    <>
      <p className="small"><Link href="/explore">Schools</Link> › <Link href={`/explore/school/${entity.id}`}>School {entity.code}</Link> › {cls.name}</p>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{cls.name} <span className="pill info">{cls.year}</span></h1>
        {can(user.role, 'rollcall') && <Link href={`/rollcall/${cls.id}?date=${today}`} className="btn small ghost">Open today&apos;s register</Link>}
      </div>
      <p className="sub">{cls.level} · {cls.teacher ?? 'no homeroom teacher'} · {kids.length} of {cls.capacity} seats</p>

      <div className="cards">
        <div className="card"><div className="k">Students</div><div className="v">{kids.length}</div><div className="n">{cls.capacity - kids.length} seats free</div></div>
        <div className="card"><div className="k">In school today</div><div className="v">{marked ? count('present') + count('late') : 'n/a'}</div><div className="n">{marked ? `${count('absent')} absent, ${count('late')} late, ${count('leave')} on leave` : 'register not taken'}</div></div>
        <div className="card"><div className="k">In a club</div><div className="v">{kids.filter((k) => k.clubs > 0).length}</div><div className="n">children with a club place</div></div>
        {showMoney && <div className="card"><div className="k">With a balance</div><div className="v">{kids.filter((k) => k.owes > 0).length}</div><div className="n">families owing</div></div>}
      </div>

      <div className="zoom-kids">
        {kids.map((k) => (
          <Link key={k.id} href={`/children/${k.id}`} className="kid">
            <span className="avatar">{k.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
            <span className="kid-body">
              <strong>{k.name}</strong>
              <span className="muted small">{k.nickname ? `${k.nickname} · ` : ''}{k.code}</span>
              <span className="kid-tags">
                {k.status ? <span className={`pill ${k.status === 'present' ? 'good' : k.status === 'absent' ? 'bad' : k.status === 'late' ? 'warn' : 'info'}`}>{k.status}</span> : <span className="pill">not marked</span>}
                {k.clubs > 0 && <span className="pill info">{k.clubs} club{k.clubs > 1 ? 's' : ''}</span>}
                {k.sibling_rank > 1 && <span className="pill info">sibling</span>}
                {k.has_medical && <span className="pill warn">medical note</span>}
                {showMoney && k.owes > 0 && <span className="pill bad">balance</span>}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
