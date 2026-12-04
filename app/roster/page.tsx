import Link from 'next/link';
import { addDutyAction, copyStaffingAction, saveDutiesAction, saveStaffingAction, setCoverAction } from '../ops-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday, years } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { addDays } from '@/lib/money';
import { coverNeeded, ROLE_LABEL, ROLES, rosterWarnings } from '@/lib/roster';

export const dynamic = 'force-dynamic';

type ClassRow = { id: number; name: string; level: string; enrolled: number; homeroom: number | null; co_teacher: number | null; assistant: number | null };
type Person = { id: number; name: string; kind: string; position: string };
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export default async function Roster({ searchParams }: { searchParams: Promise<{ term?: string; tab?: string; msg?: string; err?: string }> }) {
  await guard('roster');
  const { term: termParam, msg, err, tab: tabParam } = await searchParams;
  const tab = pickTab(tabParam, ['classes', 'duties', 'cover', 'workload'] as const);
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const db = await getDb();

  const staff = await q<Person>('select id, name, kind, position from staff where entity_id = $1 and active order by kind desc, name', [entity.id]);
  const classes = await q<ClassRow>(
    `select cl.id, cl.name, l.name as level,
            (select count(*) from enrolment e where e.class_id = cl.id and e.status = 'active') as enrolled,
            (select staff_id from staff_assignment a where a.class_id = cl.id and a.role = 'homeroom') as homeroom,
            (select staff_id from staff_assignment a where a.class_id = cl.id and a.role = 'co_teacher') as co_teacher,
            (select staff_id from staff_assignment a where a.class_id = cl.id and a.role = 'assistant') as assistant
       from class cl join level l on l.id = cl.level_id where cl.entity_id = $1 and cl.year_id = $2 order by l.sort, cl.name`, [entity.id, year.id]);
  const terms = await q<{ id: number; name: string; start_date: string; end_date: string }>('select id, name, start_date, end_date from term where year_id = $1 order by seq', [year.id]);
  const term = terms.find((t) => t.id === Number(termParam)) ?? terms[0];
  const duties = await q<{ id: number; name: string; start_time: string; end_time: string }>('select id, name, start_time, end_time from duty where entity_id = $1 and term_id = $2 order by start_time, id', [entity.id, term.id]);
  const assigned = await q<{ duty_id: number; weekday: number; staff_id: number }>(
    'select a.duty_id, a.weekday, a.staff_id from duty_assignment a join duty d on d.id = a.duty_id where d.entity_id = $1 and d.term_id = $2', [entity.id, term.id]);
  const warnings = await rosterWarnings(db, entity.id, term.id);
  const cover = await coverNeeded(db, entity.id, year.id, today, addDays(today, 30));
  const load = await q<{ id: number; name: string; position: string; classes: string | null; duties: number; clubs: number }>(
    `select s.id, s.name, s.position,
            (select string_agg(cl.name || ' (' || replace(a.role, '_', '-') || ')', ', ' order by cl.name) from staff_assignment a join class cl on cl.id = a.class_id and cl.year_id = $2 where a.staff_id = s.id) as classes,
            (select count(*) from duty_assignment da join duty d on d.id = da.duty_id and d.term_id = $3 where da.staff_id = s.id) as duties,
            (select count(*) from club_slot sl join instructor i on i.id = sl.instructor_id where i.staff_id = s.id and sl.term_id = $3) as clubs
       from staff s where s.entity_id = $1 and s.active order by s.kind desc, s.name`, [entity.id, year.id, term.id]);
  const allYears = await years();
  const previous = allYears.filter((y) => y.name < year.name).slice(-1)[0];
  const unstaffed = classes.filter((c) => !c.homeroom).length;

  const Pick = ({ name, value, people }: { name: string; value: number | null; people: Person[] }) => (
    <select name={name} className="pick" defaultValue={value ?? 0} aria-label={name}>
      <option value={0}>nobody</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
  const teachers = staff.filter((s) => s.kind === 'teacher');

  return (
    <>
      <h1>Roster <span className="pill info">{year.name}</span></h1>
      <p className="sub">School {entity.code} · class staffing is set for the year, duties for a term, and cover day by day when someone is on leave</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <Tabs base={`/roster?term=${term.id}`} current={tab} tabs={[
        { key: 'classes', label: 'Class staffing (year)', count: unstaffed || null }, { key: 'duties', label: 'Duties (term)', count: warnings.length || null },
        { key: 'cover', label: 'Cover for leave', count: cover.filter((c) => !c.cover).length || null }, { key: 'workload', label: 'Workload' },
      ]} />

      {tab === 'classes' && (
      <div className="panel scroll">
        <h2>Class staffing for {year.name}</h2>
        {unstaffed > 0 && previous && classes.every((c) => !c.homeroom && !c.co_teacher && !c.assistant) && (
          <form action={copyStaffingAction} className="row" style={{ marginBottom: 12 }}>
            <input type="hidden" name="fromYearId" value={previous.id} />
            <button className="btn ghost">Carry forward the staffing from {previous.name}</button>
            <span className="muted small">Then change whoever has moved.</span>
          </form>
        )}
        <form action={saveStaffingAction}>
          <table>
            <thead><tr><th>Class</th><th>Level</th><th className="num">Children</th>{ROLES.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
            <tbody>
              {classes.map((c) => (
                <tr key={c.id}>
                  <td><Link href={`/explore/class/${c.id}`}>{c.name}</Link></td><td>{c.level}</td><td className="num">{c.enrolled}</td>
                  <td><Pick name={`homeroom_${c.id}`} value={c.homeroom} people={teachers} /></td>
                  <td><Pick name={`co_teacher_${c.id}`} value={c.co_teacher} people={teachers} /></td>
                  <td><Pick name={`assistant_${c.id}`} value={c.assistant} people={staff} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn">Save class staffing</button>
            <span className="muted small">{unstaffed ? `${unstaffed} classes have no homeroom teacher. ` : ''}Everyone rostered to a class can take its register.</span>
          </div>
        </form>
      </div>

      )}

      {tab === 'duties' && (
      <div className="panel scroll">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Duties for {term.name}</h2>
          <div className="row">{terms.map((t) => <Link key={t.id} href={`/roster?tab=duties&term=${t.id}`} className={`btn small ${t.id === term.id ? '' : 'ghost'}`}>{t.name}</Link>)}</div>
        </div>
        <p className="muted small">{term.start_date} to {term.end_date}. The same person does the duty on that weekday all term.</p>
        {duties.length === 0 ? <p className="muted">No duties set for this term yet.</p> : (
          <form action={saveDutiesAction}>
            <input type="hidden" name="termId" value={term.id} />
            <table>
              <thead><tr><th>Duty</th>{DAYS.map((d) => <th key={d}>{d}</th>)}</tr></thead>
              <tbody>
                {duties.map((d) => (
                  <tr key={d.id}>
                    <td><strong>{d.name}</strong><div className="muted small">{d.start_time}–{d.end_time}</div></td>
                    {[1, 2, 3, 4, 5].map((w) => (
                      <td key={w}><Pick name={`duty_${d.id}_${w}`} value={assigned.find((a) => a.duty_id === d.id && a.weekday === w)?.staff_id ?? null} people={staff} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn" style={{ marginTop: 12 }}>Save duties</button>
          </form>
        )}
        <form action={addDutyAction} className="row" style={{ marginTop: 14 }}>
          <input type="hidden" name="termId" value={term.id} />
          <input type="text" name="name" className="reason" placeholder="New duty, e.g. Nap-time supervision" required />
          <input type="text" name="start" className="date" style={{ width: 80 }} placeholder="12:30" required aria-label="Starts" />
          <input type="text" name="end" className="date" style={{ width: 80 }} placeholder="14:00" required aria-label="Ends" />
          <button className="btn ghost">Add duty</button>
        </form>
        {warnings.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <strong>Clashes to look at ({warnings.length})</strong>
            {warnings.map((w, i) => <div key={i}><span className="pill warn">clash</span> {w}</div>)}
          </div>
        )}
      </div>

      )}

      {tab === 'cover' && (
      <div className="panel scroll">
        <h2>Cover needed in the next 30 days</h2>
        {cover.length === 0 ? <p className="muted">No homeroom teacher has approved leave in the next 30 days.</p> : (
          <table>
            <thead><tr><th>Date</th><th>Class</th><th>Away</th><th>Cover</th></tr></thead>
            <tbody>
              {cover.map((c) => (
                <tr key={`${c.class_id}-${c.date}`}>
                  <td>{c.date}</td><td>{c.class_name}</td><td>{c.teacher} <span className="muted small">{c.leave}</span></td>
                  <td>
                    <form action={setCoverAction} className="row">
                      <input type="hidden" name="classId" value={c.class_id} /><input type="hidden" name="date" value={c.date} />
                      <Pick name="staffId" value={c.cover_staff_id} people={staff} />
                      <button className="btn small ghost">Save</button>
                      {c.cover ? <span className="pill good">covered</span> : <span className="pill bad">no cover</span>}
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      )}

      {tab === 'workload' && (
      <div className="panel scroll">
        <h2>Workload, {term.name}</h2>
        <table>
          <thead><tr><th>Staff</th><th>Position</th><th>Classes</th><th className="num">Duties a week</th><th className="num">Club slots a week</th></tr></thead>
          <tbody>
            {load.map((s) => (
              <tr key={s.id}><td>{s.name}</td><td className="muted">{s.position}</td><td>{s.classes ?? ''}</td><td className="num">{s.duties || ''}</td><td className="num">{s.clubs || ''}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </>
  );
}
