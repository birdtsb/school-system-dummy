import Link from 'next/link';
import { guard } from '@/lib/auth';
import { confirmProgression, setUpNextYearAction, setYear } from '../actions';
import { currentEntity, currentYear } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { nextYearOf } from '@/lib/enrolment';
import { defaultProgression, type ClassOption } from '@/lib/placement';

export const dynamic = 'force-dynamic';

type ChildRow = {
  child_id: number; code: string; name: string; class_name: string; level_id: number; level_sort: number;
  action: string | null; to_class: string | null;
};
type NextClass = { id: number; name: string; level: string; level_sort: number; capacity: number; enrolled: number };

const ACTION: Record<string, [string, string]> = {
  promote: ['good', 'promoted'], repeat: ['warn', 'repeating'], graduate: ['info', 'graduated'], leave: ['bad', 'leaving'],
};

export default async function Progression({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('progression');
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const next = await nextYearOf(await getDb(), year.id);

  if (!next) {
    const nextName = `AY${Number(year.name.slice(2)) + 1}`;
    return (
      <>
        <h1>Year-end progression</h1>
        <p className="sub">School {entity.code} · {year.name} to {nextName}</p>
        <div className="panel">
          <h2>{nextName} does not exist yet</h2>
          <p>
            Setting it up copies {year.name}: term dates moved on 52 weeks, the same classes and capacities, and the same price list and
            subsidy rates, for both schools. In the real system the school edits the new prices before any invoice is issued.
          </p>
          <form action={setUpNextYearAction}><button className="btn">Set up {nextName}</button></form>
        </div>
      </>
    );
  }

  const children = await q<ChildRow>(
    `select cy.child_id, c.code, c.name, cy.class_name, cy.level_id, l.sort as level_sort, d.action, tc.name as to_class
       from child_year cy
       join child c on c.id = cy.child_id
       join level l on l.id = cy.level_id
       left join progression_decision d on d.child_id = cy.child_id and d.from_year_id = cy.year_id
       left join class tc on tc.id = d.to_class_id
      where cy.entity_id = $1 and cy.year_id = $2 and cy.status = 'active'
      order by l.sort, cy.class_name, c.name`, [entity.id, year.id]);
  const nextClasses = await q<NextClass>(
    `select cl.id, cl.name, l.name as level, l.sort as level_sort, cl.capacity,
            (select count(*) from enrolment e where e.class_id = cl.id and e.status = 'active') as enrolled
       from class cl join level l on l.id = cl.level_id
      where cl.entity_id = $1 and cl.year_id = $2 order by l.sort, cl.name`, [entity.id, next.id]);
  const top = (await one<{ s: number }>('select max(sort) as s from level')).s;

  const options: ClassOption[] = nextClasses.map((c) => ({ id: c.id, name: c.name, levelSort: c.level_sort, free: c.capacity - c.enrolled }));
  const undecided = children.filter((c) => !c.action);
  const count = (a: string) => children.filter((c) => c.action === a).length;
  const groups = [...new Set(children.map((c) => c.class_name))];

  return (
    <>
      <h1>Year-end progression</h1>
      <p className="sub">School {entity.code} · {year.name} to {next.name} · {children.length} children enrolled this year</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="cards">
        <div className="card"><div className="k">To decide</div><div className="v">{undecided.length}</div><div className="n">children</div></div>
        <div className="card"><div className="k">Promoted</div><div className="v">{count('promote')}</div><div className="n">up one level</div></div>
        <div className="card"><div className="k">Repeating</div><div className="v">{count('repeat')}</div><div className="n">same level</div></div>
        <div className="card"><div className="k">Graduated</div><div className="v">{count('graduate')}</div><div className="n">finished K3</div></div>
        <div className="card"><div className="k">Leaving</div><div className="v">{count('leave')}</div><div className="n">no place next year</div></div>
      </div>

      <div className="panel scroll">
        <h2>{next.name} classes after progression</h2>
        <table>
          <thead><tr><th>Class</th><th>Level</th><th className="num">Placed</th><th className="num">Capacity</th><th className="num">Seats open for admissions</th></tr></thead>
          <tbody>
            {nextClasses.map((c) => (
              <tr key={c.id}><td>{c.name}</td><td>{c.level}</td><td className="num">{c.enrolled}</td><td className="num">{c.capacity}</td><td className="num">{c.capacity - c.enrolled}</td></tr>
            ))}
          </tbody>
        </table>
        {undecided.length === 0 && (
          <form action={setYear} style={{ marginTop: 14 }} className="row">
            <button className="btn" name="year" value={next.id}>Switch to {next.name}</button>
            <span className="muted small">Then issue {next.name} Term 1 invoices from the <Link href="/dashboard">demo walkthrough</Link>.</span>
          </form>
        )}
      </div>

      <form action={confirmProgression}>
        <div className="panel scroll">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Decisions</h2>
            {undecided.length > 0 && <button className="btn">Confirm progression for {undecided.length} children</button>}
          </div>
          <p className="muted small" style={{ marginTop: 0 }}>
            Each child is proposed for the next level, in the class with the same room number. Change any row before confirming. A confirmed decision is locked in this dummy.
          </p>
          <table>
            <thead><tr><th>Code</th><th>Child</th><th>{year.name} class</th><th>{next.name}</th></tr></thead>
            <tbody>
              {groups.map((g) => [
                <tr className="group" key={`g-${g}`}><td colSpan={4}>{g}</td></tr>,
                ...children.filter((c) => c.class_name === g).map((c) => (
                  <tr key={c.child_id}>
                    <td>{c.code}</td>
                    <td><Link href={`/children/${c.child_id}`}>{c.name}</Link></td>
                    <td>{c.class_name}</td>
                    <td>
                      {c.action ? (
                        <><span className={`pill ${ACTION[c.action][0]}`}>{ACTION[c.action][1]}</span> {c.to_class ?? ''}</>
                      ) : (
                        <select name={`decision_${c.child_id}`} className="pick" defaultValue={defaultProgression(c.level_sort, c.class_name, top, options)}>
                          {c.level_sort < top && (
                            <optgroup label="Move up">
                              {nextClasses.filter((n) => n.level_sort === c.level_sort + 1).map((n) => <option key={n.id} value={`class:${n.id}`}>{n.name}</option>)}
                            </optgroup>
                          )}
                          <optgroup label="Repeat the level">
                            {nextClasses.filter((n) => n.level_sort === c.level_sort).map((n) => <option key={n.id} value={`class:${n.id}`}>{n.name} (repeat)</option>)}
                          </optgroup>
                          <optgroup label="No place next year">
                            {c.level_sort >= top && <option value="graduate">Graduate</option>}
                            <option value="leave">Leaving the school</option>
                          </optgroup>
                        </select>
                      )}
                    </td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      </form>
    </>
  );
}
