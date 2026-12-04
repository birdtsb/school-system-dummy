import { canSeeEntity, guard } from '@/lib/auth';
import { currentEntity, entities } from '@/lib/context';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Row = { id: number; at: string; action: string; subject: string; detail: string | null; actor: string | null; school: string | null };

const GROUPS: Record<string, string[]> = {
  Money: ['invoice', 'bank', 'match', 'receipt', 'credit', 'refund', 'counter', 'discount', 'staff_child', 'shop', 'petty', 'purchase', 'family_credit'],
  Approvals: ['approval'],
  Students: ['application', 'class_move', 'progression', 'child_exit', 'letter', 'lead', 'year_setup'],
  Clubs: ['club'],
  'Staff and roster': ['leave', 'roster', 'cover', 'staff_registered'],
  Calendar: ['calendar'],
};

const words = (action: string) => action.replace(/_/g, ' ');

export default async function Audit({ searchParams }: { searchParams: Promise<{ q?: string; group?: string; who?: string }> }) {
  const user = await guard('audit');
  const sp = await searchParams;
  const entity = await currentEntity();
  const term = (sp.q ?? '').trim();
  const group = sp.group && GROUPS[sp.group] ? sp.group : '';
  const who = (sp.who ?? '').trim();
  const schools = (await entities()).filter((e) => canSeeEntity(user, e.id));

  // A director sees their own school; the owner sees the school selected at the top.
  const rows = await q<Row>(
    `select a.id, to_char(a.at, 'YYYY-MM-DD HH24:MI') as at, a.action, a.subject, a.detail, a.actor, e.code as school
       from audit_log a left join entity e on e.id = a.entity_id
      where (a.entity_id = $1 or a.entity_id is null)
        and ($2 = '' or a.subject ilike '%' || $2 || '%' or a.detail ilike '%' || $2 || '%' or a.action ilike '%' || $2 || '%')
        and ($3 = '' or a.actor = $3)
        and ($4::text[] is null or exists (select 1 from unnest($4::text[]) p where a.action like p || '%'))
      order by a.id desc limit 300`, [entity.id, term, who, group ? GROUPS[group] : null]);
  const actors = await q<{ actor: string }>('select distinct actor from audit_log where actor is not null and (entity_id = $1 or entity_id is null) order by 1', [entity.id]);

  return (
    <>
      <h1>Audit log</h1>
      <p className="sub">School {entity.code}{schools.length > 1 ? ' · switch school at the top right' : ''} · the latest 300 entries that match · times are real clock time, not the demo date</p>
      <form className="row" style={{ marginBottom: 16 }}>
        <input type="search" name="q" defaultValue={term} className="reason" placeholder="Invoice number, name, word…" />
        <select name="group" className="pick" defaultValue={group}><option value="">Every area</option>{Object.keys(GROUPS).map((g) => <option key={g}>{g}</option>)}</select>
        <select name="who" className="pick" defaultValue={who}><option value="">Everyone</option>{actors.map((a) => <option key={a.actor}>{a.actor}</option>)}</select>
        <button className="btn">Filter</button>
      </form>
      <div className="panel scroll">
        {rows.length === 0 ? <p className="muted">Nothing matches.</p> : (
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>About</th><th>Detail</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="muted">{r.at}</td><td>{r.actor ?? <span className="muted">not recorded</span>}</td>
                  <td>{words(r.action)}</td><td>{r.subject}</td><td className="muted">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="muted small">Entries from before this screen existed have no name or school against them. Nothing here can be edited or deleted from the app.</p>
    </>
  );
}
