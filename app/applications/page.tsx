import Link from 'next/link';
import { guard } from '@/lib/auth';
import { AppStatus } from '@/components/StatusPill';
import { currentEntity } from '@/lib/context';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Row = {
  id: number; reference: string; submitted_at: string; status: string; child_name: string; guardian_name: string;
  level: string; requested_start: string; class: string | null; invoice_id: number | null; invoice_status: string | null;
};

export default async function Applications() {
  const user = await guard('admissions');
  const entity = await currentEntity();
  const rows = await q<Row>(
    `select a.id, a.reference, a.submitted_at, a.status, a.child_name, a.guardian_name, l.name as level, a.requested_start,
            cl.name as class, i.id as invoice_id, i.status as invoice_status
       from application a
       join level l on l.id = a.proposed_level_id
       left join class cl on cl.id = a.class_id
       left join invoice i on i.id = (select min(id) from invoice where child_id = a.child_id and kind = 'term')
      where a.entity_id = $1
      order by (a.status = 'submitted') desc, a.submitted_at desc`, [entity.id]);

  return (
    <>
      <h1>Applications</h1>
      <p className="sub">
        School {entity.code} review queue · <Link href="/register">open the parent form</Link>
      </p>
      {rows.length === 0 ? <div className="panel">No applications yet.</div> : (
        <div className="panel scroll">
          <table>
            <thead>
              <tr><th>Reference</th><th>Submitted</th><th>Child</th><th>Guardian</th><th>Level</th><th>Start</th><th>Status</th><th>Class</th><th>First invoice</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/applications/${r.id}`}>{r.reference}</Link></td>
                  <td>{r.submitted_at.slice(0, 10)}</td>
                  <td>{r.child_name}</td>
                  <td>{r.guardian_name}</td>
                  <td>{r.level}</td>
                  <td>{r.requested_start}</td>
                  <td><AppStatus status={r.status} /></td>
                  <td>{r.class ?? ''}</td>
                  <td>
                    {r.invoice_id
                      ? <Link href={`/invoices/${r.invoice_id}`}>{r.invoice_status === 'paid' ? 'paid' : 'issued'}</Link>
                      : r.status === 'accepted' ? <span className="muted">not issued</span> : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
