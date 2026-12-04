import Link from 'next/link';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear } from '@/lib/context';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Row = {
  id: number; code: string; name: string; class: string; family: string; joined_date: string; term_start: string;
  subsidy_eligible: boolean; is_new: boolean; sibling_rank: number; options: string | null; moves: number; decision: string | null;
};

export default async function Children() {
  const user = await guard('students');
  const entity = await currentEntity();
  const year = await currentYear();
  const rows = await q<Row>(
    `select c.id, c.code, c.name, cy.class_name as class, f.code as family, cy.joined_date, c.subsidy_eligible, c.is_new, c.sibling_rank,
            (select min(start_date) from term where year_id = cy.year_id) as term_start,
            (select string_agg(fi.name, ', ') from fee_assignment fa join fee_item fi on fi.id = fa.fee_item_id where fa.child_id = c.id) as options,
            (select count(*) from enrolment e where e.child_id = c.id and e.year_id = cy.year_id and e.status = 'moved') as moves,
            (select d.action from progression_decision d where d.child_id = c.id and d.from_year_id = cy.year_id) as decision
       from child_year cy
       join child c on c.id = cy.child_id
       join family f on f.id = c.family_id
      where cy.entity_id = $1 and cy.year_id = $2 and cy.status = 'active'
      order by cy.level_id, cy.class_name, c.name`, [entity.id, year.id]);

  return (
    <>
      <h1>Children <span className="pill info">{year.name}</span></h1>
      <p className="sub">{rows.length} enrolled in School {entity.code}. Every name is invented. Open a child to see history or move them to another class.</p>
      <div className="panel scroll">
        <table>
          <thead>
            <tr><th>Code</th><th>Name</th><th>Class</th><th>Family</th><th>Joined</th><th>Flags</th><th>Optional items</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td>{r.code}</td>
                <td><Link href={`/children/${r.id}`}>{r.name}</Link></td>
                <td>{r.class}</td>
                <td>{r.family}</td>
                <td>{r.joined_date}</td>
                <td>
                  {r.is_new && year.id === 1 && <span className="pill info">new</span>}{' '}
                  {r.joined_date > r.term_start && <span className="pill warn">late start</span>}{' '}
                  {r.sibling_rank > 1 && <span className="pill good">sibling</span>}{' '}
                  {!r.subsidy_eligible && <span className="pill bad">no subsidy</span>}{' '}
                  {r.moves > 0 && <span className="pill warn">moved class</span>}{' '}
                  {r.decision && <span className="pill info">{r.decision === 'promote' ? 'promoted' : r.decision === 'repeat' ? 'repeating' : r.decision === 'graduate' ? 'graduating' : 'leaving'}</span>}
                </td>
                <td className="muted">{r.options ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
