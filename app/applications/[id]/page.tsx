import Link from 'next/link';
import { guard } from '@/lib/auth';
import { notFound } from 'next/navigation';
import { acceptApp, decideApp, issueFirstInvoice } from '../../actions';
import { AppStatus } from '@/components/StatusPill';
import { previewFirstInvoice } from '@/lib/collection';
import { currentEntity } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { ageOn, cutoffFor } from '@/lib/placement';

export const dynamic = 'force-dynamic';

type App = {
  id: number; reference: string; submitted_at: string; status: string; guardian_name: string; guardian_phone: string; relationship: string;
  child_name: string; child_dob: string; thai_national: boolean; requested_start: string; sibling_child_code: string | null;
  medical_notes: string | null; consent_general: boolean; consent_medical: boolean; proposed_level_id: number; level: string;
  lead_id: number | null; lead_ref: string | null;
  details: import('@/lib/registration').ApplicationDetails | null;
  decided_at: string | null; child_id: number | null; child_code: string | null; class: string | null; family: string | null; sibling_rank: number | null;
};
type ClassRow = { id: number; name: string; level_id: number; capacity: number; enrolled: number };

export default async function ApplicationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ err?: string }> }) {
  const user = await guard('admissions');
  const { id } = await params;
  const { err } = await searchParams;
  const entity = await currentEntity();
  const app = await one<App>(
    `select a.*, l.name as level, c.code as child_code, c.sibling_rank, cl.name as class, f.name || ' (' || f.code || ')' as family,
            (select reference from lead where id = a.lead_id) as lead_ref
       from application a
       join level l on l.id = a.proposed_level_id
       left join child c on c.id = a.child_id
       left join class cl on cl.id = a.class_id
       left join family f on f.id = a.family_id
      where a.id = $1 and a.entity_id = $2`, [Number(id), entity.id]);
  if (!app) notFound();

  const options = await q<{ name: string }>(
    'select f.name from application_option o join fee_item f on f.id = o.fee_item_id where o.application_id = $1 order by f.id', [app.id]);
  const sibling = app.sibling_child_code
    ? await one<{ name: string; family: string }>(
      `select c.name, f.name || ' (' || f.code || ')' as family from child c join family f on f.id = c.family_id
        where c.entity_id = $1 and c.code = $2`, [entity.id, app.sibling_child_code])
    : undefined;
  const classes = await q<ClassRow>(
    `select cl.id, cl.name, cl.level_id, cl.capacity,
            (select count(*) from enrolment e where e.class_id = cl.id and e.status = 'active') as enrolled
       from class cl
      where cl.entity_id = $1
        and cl.year_id = (select t.year_id from term t where t.end_date >= $2::date order by t.start_date limit 1)
      order by cl.level_id, cl.name`, [entity.id, app.requested_start]);
  const invoice = app.child_id
    ? await one<{ id: number; number: string; status: string; total: number }>(
      "select id, number, status, total from invoice where child_id = $1 and kind = 'term' order by id limit 1", [app.child_id])
    : undefined;
  const preview = app.child_id && !invoice ? await previewFirstInvoice(entity.id, app.child_id) : null;

  const open = app.status === 'submitted' || app.status === 'waitlisted';
  const accepted = app.status === 'accepted';
  const paid = invoice?.status === 'paid';
  const steps: { what: string; state: 'done' | 'now' | '' }[] = [
    { what: 'Application submitted', state: 'done' },
    { what: accepted ? `Placed in ${app.class}` : app.status === 'declined' ? 'Declined' : app.status === 'waitlisted' ? 'On the waitlist' : 'Review and place', state: accepted ? 'done' : 'now' },
    { what: invoice ? `Invoice ${invoice.number}` : 'Issue first invoice', state: invoice ? 'done' : accepted ? 'now' : '' },
    { what: paid ? 'Paid and receipted' : 'Parent pays by QR', state: paid ? 'done' : invoice ? 'now' : '' },
  ];
  const sameLevel = classes.filter((c) => c.level_id === app.proposed_level_id);
  const otherLevels = classes.filter((c) => c.level_id !== app.proposed_level_id);
  const firstFree = sameLevel.find((c) => c.enrolled < c.capacity)?.id;

  const ClassChoice = ({ c }: { c: ClassRow }) => {
    const free = c.capacity - c.enrolled;
    return (
      <label className="choice">
        <input type="radio" name="classId" value={c.id} disabled={free <= 0} defaultChecked={c.id === firstFree} />
        <strong>{c.name}</strong>
        <span className={free > 0 ? 'muted' : 'pill bad'}>{free > 0 ? `${free} of ${c.capacity} seats free` : 'full'}</span>
      </label>
    );
  };

  return (
    <>
      <p className="small"><Link href="/applications">← All applications</Link></p>
      <h1>Application {app.reference} <AppStatus status={app.status} /></h1>
      <p className="sub">
        {entity.name_en} · submitted {app.submitted_at}
        {app.lead_id && <> · from enquiry <Link href={`/crm/${app.lead_id}`}>{app.lead_ref}</Link></>}
      </p>
      {err && <div className="err">{err}</div>}

      <ol className="timeline">
        {steps.map((s, i) => (
          <li key={i} className={s.state}><div className="step">Step {i + 1}</div><div className="what">{s.what}</div></li>
        ))}
      </ol>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="panel">
          <h2>What the parent sent</h2>
          <dl className="kv">
            <dt>Child</dt><dd>{app.child_name}</dd>
            <dt>Date of birth</dt><dd>{app.child_dob} · age {ageOn(app.child_dob, cutoffFor(app.requested_start))} on {cutoffFor(app.requested_start)}</dd>
            <dt>Proposed level</dt><dd>{app.level}</dd>
            <dt>Start date</dt><dd>{app.requested_start}</dd>
            <dt>Thai national</dt><dd>{app.thai_national ? 'Yes, subsidy applies' : 'No, no subsidy'}</dd>
            <dt>Guardian</dt><dd>{app.guardian_name} ({app.relationship}) · {app.guardian_phone}</dd>
            <dt>Sibling code</dt>
            <dd>
              {!app.sibling_child_code ? 'none'
                : sibling ? <>{app.sibling_child_code}: {sibling.name}, {sibling.family}</>
                  : <span className="pill bad">{app.sibling_child_code} not found in School {entity.code}</span>}
            </dd>
            <dt>Optional items</dt><dd>{options.length ? options.map((o) => o.name).join(', ') : 'none'}</dd>
            <dt>Medical notes</dt>
            <dd>
              {!app.medical_notes ? 'none'
                : app.consent_medical ? <>{app.medical_notes} <span className="pill good">explicit consent</span></>
                  : <span className="pill bad">given without consent, will not be stored</span>}
            </dd>
            <dt>General consent</dt><dd>{app.consent_general ? 'Given (v1-dummy)' : 'Missing'}</dd>
            {app.details && (
              <>
                <dt>Child details</dt>
                <dd>{[app.details.child.nickname, app.details.child.gender, app.details.child.nationality, app.details.child.idNumber && `ID ${app.details.child.idNumber}`, app.details.child.bloodType && `blood ${app.details.child.bloodType}`].filter(Boolean).join(' · ')}</dd>
                <dt>Previous school</dt><dd>{app.details.child.previousSchool || 'none'}</dd>
                <dt>Address</dt><dd>{app.details.address}</dd>
                <dt>Second parent</dt><dd>{app.details.parent2 ? `${app.details.parent2.name} (${app.details.parent2.relationship}) · ${app.details.parent2.phone}` : 'none'}</dd>
                <dt>Emergency</dt>
                <dd>{app.details.emergency.map((e) => `${e.name} (${e.relationship}) ${e.phone}${e.pickup ? ', may pick up' : ''}`).join('; ')}</dd>
              </>
            )}
          </dl>
        </div>

        {open && (
          <div className="panel">
            <h2>Decide and place</h2>
            <form action={acceptApp}>
              <input type="hidden" name="applicationId" value={app.id} />
              {classes.length === 0 && (
                <div className="err">No classes exist yet for the year this child starts. Set up the next year under Progression first.</div>
              )}
              <div className="muted small">Classes at the proposed level, {app.level}</div>
              {sameLevel.map((c) => <ClassChoice c={c} key={c.id} />)}
              <details style={{ margin: '8px 0 12px' }}>
                <summary className="muted small">Place in a different level</summary>
                {otherLevels.map((c) => <ClassChoice c={c} key={c.id} />)}
              </details>
              <button className="btn" disabled={!classes.some((c) => c.enrolled < c.capacity)}>Accept and place</button>
            </form>
            <div className="row" style={{ marginTop: 12 }}>
              {app.status !== 'waitlisted' && (
                <form action={decideApp}>
                  <input type="hidden" name="applicationId" value={app.id} />
                  <input type="hidden" name="status" value="waitlisted" />
                  <button className="btn ghost">Put on waitlist</button>
                </form>
              )}
              <form action={decideApp}>
                <input type="hidden" name="applicationId" value={app.id} />
                <input type="hidden" name="status" value="declined" />
                <button className="btn danger">Decline</button>
              </form>
            </div>
          </div>
        )}

        {accepted && (
          <div className="panel">
            <h2>Created on acceptance</h2>
            <dl className="kv">
              <dt>Student code</dt><dd><strong>{app.child_code}</strong> <span className="muted">(Ref1 on every payment)</span></dd>
              <dt>Class</dt><dd>{app.class}</dd>
              <dt>Family</dt><dd>{app.family}</dd>
              <dt>Sibling rank</dt><dd>{app.sibling_rank === 1 ? 'First child, no discount' : `Child ${app.sibling_rank} in the family, sibling discount applies`}</dd>
              <dt>Consents stored</dt><dd>General{app.consent_medical ? ' and medical' : ''}</dd>
            </dl>
          </div>
        )}
      </div>

      {preview && (
        <div className="panel scroll" style={{ marginTop: 20 }}>
          <h2>First invoice preview · {preview.term.name}</h2>
          <table>
            <thead><tr><th>Item</th><th className="num">Full price</th><th className="num">Charged</th><th className="num">Discount</th><th className="num">Net (THB)</th></tr></thead>
            <tbody>
              {preview.lines.map((l, i) => (
                <tr key={i}>
                  <td>{l.description}{l.discountReason && <span className="muted small"> · {l.discountReason}</span>}</td>
                  <td className="num">{l.kind === 'fee' ? fmt(l.unitPrice) : ''}</td>
                  <td className="num">{fmt(l.gross)}</td>
                  <td className="num">{l.discount ? fmt(-l.discount) : ''}</td>
                  <td className="num">{fmt(l.net)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={4}>Total payable by parent</td><td className="num">{fmt(preview.total)}</td></tr></tfoot>
          </table>
          <form action={issueFirstInvoice} style={{ marginTop: 14 }}>
            <input type="hidden" name="childId" value={app.child_id ?? ''} />
            <button className="btn">Issue this invoice</button>
          </form>
        </div>
      )}

      {invoice && (
        <div className="panel" style={{ marginTop: 20 }}>
          <h2>First invoice</h2>
          <p>
            <Link href={`/invoices/${invoice.id}`}>{invoice.number}</Link> for THB {fmt(invoice.total)} ·{' '}
            {paid ? <span className="pill good">paid</span> : <span className="pill info">waiting for payment</span>}
          </p>
        </div>
      )}
    </>
  );
}
