import Link from 'next/link';
import { appsFor, ROLE_LABEL, type AppKey } from '@/lib/apps';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { one } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const user = await guard('home');
  const { denied } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const apps = appsFor(user.role);
  const groups = [...new Set(apps.map((a) => a.group))];

  // Small counters so each tile says whether something is waiting.
  const n = async (sql: string, params: unknown[] = [entity.id]) => (await one<{ n: number }>(sql, params)).n;
  const badge: Partial<Record<AppKey, string>> = {};
  const has = (k: AppKey) => apps.some((a) => a.key === k);
  if (has('admissions')) { const c = await n("select count(*) as n from application where entity_id = $1 and status = 'submitted'"); if (c) badge.admissions = `${c} to review`; }
  if (has('crm')) {
    const c = await n("select count(*) as n from lead where entity_id = $1 and stage not in ('applied', 'enrolled', 'lost') and next_follow_up <= $2::date", [entity.id, today]);
    if (c) badge.crm = `${c} follow-ups due`;
  }
  if (has('hr')) { const c = await n("select count(*) as n from leave_request where entity_id = $1 and status = 'pending'"); if (c) badge.hr = `${c} leave requests`; }
  if (has('stock')) {
    const c = await n(
      `select count(*) as n from stock_item i where i.entity_id = $1
          and (select coalesce(sum(qty), 0) from stock_movement m where m.item_id = i.id) <= i.reorder_level`);
    if (c) badge.stock = `${c} items low`;
  }
  if (has('approvals')) {
    const c = (await one<{ n: number }>(
      "select count(*) as n from approval_request where status = 'pending' and ($1::int is null or entity_id = $1) and (requested_by_id is null or requested_by_id <> $2)", [user.entity_id, user.id])).n;
    if (c) badge.approvals = `${c} waiting`;
  }
  if (has('roster')) {
    const c = await n(
      `select count(*) as n from leave_request r join staff_assignment a on a.staff_id = r.staff_id and a.role = 'homeroom'
        where r.entity_id = $1 and r.status = 'approved' and r.end_date >= $2::date and r.start_date <= $2::date + 14`, [entity.id, today]);
    if (c) badge.roster = `${c} teachers on leave soon`;
  }
  if (has('attendance')) {
    const c = await n(
      `select count(*) as n from class cl where cl.entity_id = $1 and cl.year_id = (select min(id) from academic_year)
          and not exists (select 1 from roll_call r where r.class_id = cl.id and r.att_date = $2::date)`, [entity.id, today]);
    badge.attendance = c ? `${c} classes not yet in` : 'all registers in';
  }

  return (
    <>
      <h1>Hello, {user.display_name}</h1>
      <p className="sub">{ROLE_LABEL[user.role]} · {user.entity_id === null ? `viewing School ${entity.code}` : entity.name_en} · {apps.length} apps</p>
      {denied && <div className="err">That app is not available to your role.</div>}

      {groups.map((g) => (
        <section key={g} style={{ marginBottom: 22 }}>
          <h2 className="grouphead">{g}</h2>
          <div className="tiles">
            {apps.filter((a) => a.group === g).map((a) => (
              <Link key={a.key} href={a.href} className="tile">
                <div className="tile-name">{a.name}</div>
                <div className="tile-blurb">{a.blurb}</div>
                {badge[a.key] && <span className="pill warn">{badge[a.key]}</span>}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
