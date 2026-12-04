import Link from 'next/link';
import { notFound } from 'next/navigation';
import { closeIncidentAction, parentInformedAction } from '../../../wellbeing-actions';
import { PrintButton } from '@/components/PrintButton';
import { guard } from '@/lib/auth';
import { currentEntity } from '@/lib/context';
import { getDb, one } from '@/lib/db';
import { canSeeChildHealth, INCIDENT_CATEGORY, SEVERITY } from '@/lib/wellbeing';

export const dynamic = 'force-dynamic';

type Inc = {
  id: number; number: string; child_id: number; child: string; code: string; occurred_on: string; occurred_time: string | null; location: string; category: string; severity: string;
  description: string; action_taken: string; witnesses: string | null; parent_informed: boolean; parent_informed_at: string | null; parent_informed_how: string | null;
  follow_up: string | null; status: string; closed_by: string | null; closed_on: string | null; closed_note: string | null; reported_by: string; reported_by_id: number | null; created_at: string;
};

export default async function IncidentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('wellbeing');
  const { id } = await params;
  const sp = await searchParams;
  const entity = await currentEntity();
  const inc = await one<Inc>(
    'select i.*, c.name as child, c.code from incident i join child c on c.id = i.child_id where i.id = $1 and i.entity_id = $2', [Number(id), entity.id]);
  if (!inc) notFound();
  if (inc.reported_by_id !== user.id && !(await canSeeChildHealth(await getDb(), user, inc.child_id))) notFound();
  const office = user.role !== 'teacher';
  const needsDirector = ['medical', 'serious'].includes(inc.severity);

  return (
    <>
      <div className="row noprint" style={{ justifyContent: 'space-between' }}>
        <p className="small" style={{ margin: 0 }}><Link href="/wellbeing?tab=incidents">← Incidents</Link> · <Link href={`/children/${inc.child_id}?tab=health`}>{inc.child}&apos;s record</Link></p>
        <PrintButton label="Print the report" />
      </div>
      <h1>Incident {inc.number} {inc.status === 'open' ? <span className="pill warn">open</span> : <span className="pill">closed</span>}</h1>
      <p className="sub">{inc.child} ({inc.code}) · {inc.occurred_on}{inc.occurred_time ? ` at ${inc.occurred_time}` : ''} · {inc.location} · reported by {inc.reported_by} on {inc.created_at.slice(0, 16)}</p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}

      <div className="panel">
        <dl className="kv">
          <dt>Category</dt><dd>{INCIDENT_CATEGORY[inc.category]}</dd>
          <dt>How serious</dt><dd><span className={`pill sev-${inc.severity}`}>{SEVERITY[inc.severity]}</span></dd>
          <dt>What happened</dt><dd style={{ whiteSpace: 'pre-line' }}>{inc.description}</dd>
          <dt>What was done</dt><dd style={{ whiteSpace: 'pre-line' }}>{inc.action_taken}</dd>
          <dt>Witnesses</dt><dd>{inc.witnesses ?? 'none named'}</dd>
          <dt>Follow-up</dt><dd>{inc.follow_up ?? 'none needed'}</dd>
          <dt>Parent told</dt><dd>{inc.parent_informed ? `${inc.parent_informed_at} · ${inc.parent_informed_how}` : <span className="pill bad">not yet</span>}</dd>
          {inc.status === 'closed' && <><dt>Closed</dt><dd>{inc.closed_on} by {inc.closed_by}: {inc.closed_note}</dd></>}
        </dl>
      </div>

      {inc.status === 'open' && (
        <div className="grid2 noprint">
          {!inc.parent_informed && (
            <div className="panel">
              <h2>Record that the parent has been told</h2>
              <form action={parentInformedAction} className="row">
                <input type="hidden" name="incidentId" value={inc.id} />
                <input type="text" name="how" className="reason" placeholder="e.g. told father at pick-up" required />
                <button className="btn">Save</button>
              </form>
            </div>
          )}
          <div className="panel">
            <h2>Close the incident</h2>
            {!office ? <p className="muted">The school office closes incidents once the parent has been told.</p> : (
              <form action={closeIncidentAction} className="row">
                <input type="hidden" name="incidentId" value={inc.id} />
                <input type="text" name="note" className="reason" placeholder="How it was resolved" required />
                <button className="btn ghost">Close</button>
              </form>
            )}
            <p className="muted small" style={{ marginBottom: 0 }}>{needsDirector ? 'Because a doctor or hospital was involved, a director closes this one.' : 'The record is kept after closing and cannot be edited.'}</p>
          </div>
        </div>
      )}
    </>
  );
}
