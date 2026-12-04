import Link from 'next/link';
import { currentEntity } from '@/lib/context';
import { one } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Thanks({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  const entity = await currentEntity();
  const app = await one<{ id: number; reference: string; child_name: string; level: string; requested_start: string }>(
    `select a.id, a.reference, a.child_name, l.name as level, a.requested_start
       from application a join level l on l.id = a.proposed_level_id
      where a.reference = $1 and a.entity_id = $2`, [ref ?? '', entity.id]);

  if (!app) return <div className="panel">Application not found.</div>;
  return (
    <>
      <h1>Application received <span className="pill info">parent view</span></h1>
      <p className="sub">{entity.name_en}</p>
      <div className="panel">
        <dl className="kv">
          <dt>Reference</dt><dd><strong>{app.reference}</strong></dd>
          <dt>Child</dt><dd>{app.child_name}</dd>
          <dt>Proposed level</dt><dd>{app.level} (by date of birth)</dd>
          <dt>Start date</dt><dd>{app.requested_start}</dd>
        </dl>
        <p>The school reviews the application, confirms a class, then sends the first invoice with a QR code to pay.</p>
        <p className="muted small">
          Staff side of this dummy: <Link href={`/applications/${app.id}`}>open this application in the review queue</Link>.
        </p>
      </div>
    </>
  );
}
