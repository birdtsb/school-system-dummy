import Link from 'next/link';
import { can } from '@/lib/apps';
import { guard } from '@/lib/auth';
import { currentEntity } from '@/lib/context';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Hit = { href: string; title: string; detail: string };

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await guard('search');
  const entity = await currentEntity();
  const term = ((await searchParams).q ?? '').trim();
  const like = `%${term.replace(/[%_]/g, '')}%`;
  const groups: { name: string; hits: Hit[] }[] = [];
  const add = (name: string, hits: Hit[]) => { if (hits.length) groups.push({ name, hits }); };

  if (term.length >= 2) {
    // Each block runs only if this role can open what it would find.
    if (can(user.role, 'students')) {
      add('Children', await q<Hit>(
        `select '/children/' || c.id as href, c.name || coalesce(' “' || c.nickname || '”', '') as title,
                c.code || coalesce(' · ' || (select cy.class_name from child_year cy where cy.child_id = c.id and cy.status = 'active' order by cy.year_id limit 1), '')
                  || case when c.exit_date is not null then ' · left ' || c.exit_date else '' end as detail
           from child c where c.entity_id = $1 and (c.name ilike $2 or c.nickname ilike $2 or c.code ilike $2 or c.id_number ilike $2) order by c.name limit 12`, [entity.id, like]));
      add('Parents and guardians', await q<Hit>(
        `select '/children/' || (select min(c.id) from child c where c.family_id = g.family_id) as href, g.name as title,
                g.relationship || ' · ' || g.phone || ' · ' || f.name as detail
           from guardian g join family f on f.id = g.family_id
          where g.entity_id = $1 and (g.name ilike $2 or g.phone ilike $2 or g.email ilike $2) order by g.name limit 12`, [entity.id, like]));
    }
    if (can(user.role, 'billing')) {
      add('Invoices', await q<Hit>(
        `select '/invoices/' || i.id as href, i.number as title, c.name || ' · THB ' || trim(to_char(i.total / 100.0, '999,999,990.00')) || ' · ' || i.status as detail
           from invoice i join child c on c.id = i.child_id where i.entity_id = $1 and (i.number ilike $2 or i.ref2 ilike $2) order by i.id desc limit 12`, [entity.id, like]));
    }
    if (can(user.role, 'crm')) {
      add('Enquiries', await q<Hit>(
        `select '/crm/' || l.id as href, l.child_name as title, l.reference || ' · ' || l.guardian_name || ' · ' || l.stage as detail
           from lead l where l.entity_id = $1 and (l.child_name ilike $2 or l.guardian_name ilike $2 or l.reference ilike $2 or l.guardian_phone ilike $2) order by l.id desc limit 12`, [entity.id, like]));
      add('Applications', await q<Hit>(
        `select '/applications/' || a.id as href, a.child_name as title, a.reference || ' · ' || a.guardian_name || ' · ' || a.status as detail
           from application a where a.entity_id = $1 and (a.child_name ilike $2 or a.guardian_name ilike $2 or a.reference ilike $2) order by a.id desc limit 12`, [entity.id, like]));
    }
    if (can(user.role, 'hr')) {
      add('Staff', await q<Hit>(
        `select '/hr/staff/' || s.id as href, s.name as title, s.code || ' · ' || s.position as detail
           from staff s where s.entity_id = $1 and (s.name ilike $2 or s.code ilike $2 or s.position ilike $2) order by s.name limit 12`, [entity.id, like]));
    }
    if (can(user.role, 'clubs')) {
      add('Clubs', await q<Hit>(
        `select '/clubs/slots/' || s.id as href, c.name || ' club' as title,
                (array['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])[s.weekday + 1] || ' ' || s.start_time || ' · ' || i.name as detail
           from club_slot s join club c on c.id = s.club_id join instructor i on i.id = s.instructor_id
          where s.entity_id = $1 and (c.name ilike $2 or i.name ilike $2) order by c.name, s.weekday limit 12`, [entity.id, like]));
    }
    if (can(user.role, 'stock')) {
      add('Shop items', await q<Hit>(
        `select '/stock' as href, i.name || coalesce(' (' || i.size || ')', '') as title, i.sku as detail
           from stock_item i where i.entity_id = $1 and (i.name ilike $2 or i.sku ilike $2) order by i.name limit 12`, [entity.id, like]));
    }
  }
  const total = groups.reduce((s, g) => s + g.hits.length, 0);

  return (
    <>
      <h1>Search</h1>
      <form className="row" style={{ marginBottom: 16 }}>
        <input type="search" name="q" defaultValue={term} className="reason" style={{ width: 360 }} placeholder="Name, nickname, code, phone, invoice number…" autoFocus />
        <button className="btn">Search</button>
      </form>
      {term.length < 2 ? <p className="muted">Type at least two characters. Results cover School {entity.code} and only what your role can open.</p>
        : total === 0 ? <div className="panel">Nothing found for “{term}” in School {entity.code}.</div> : (
          <>
            <p className="sub">{total} results for “{term}” in School {entity.code}</p>
            {groups.map((g) => (
              <div className="panel" key={g.name}>
                <h2>{g.name} ({g.hits.length})</h2>
                {g.hits.map((h, i) => (
                  <div key={i} className="row" style={{ padding: '5px 0' }}>
                    <Link href={h.href}><strong>{h.title}</strong></Link><span className="muted">{h.detail}</span>
                  </div>
                ))}
              </div>
            ))}
          </>
        )}
    </>
  );
}
