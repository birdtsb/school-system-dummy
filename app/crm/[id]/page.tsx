import Link from 'next/link';
import { guard } from '@/lib/auth';
import { notFound } from 'next/navigation';
import { leadNoteAction, leadStageAction, saveQuestionnaireAction } from '../../actions';
import { QuestionnaireFields } from '@/components/QuestionnaireFields';
import { LeadStage } from '@/components/StatusPill';
import { currentEntity, demoToday } from '@/lib/context';
import { canSetStage, LOST_REASONS, PRIORITIES, SCHOOL_STATUS, STAGE_LABEL, STAGES, type Stage } from '@/lib/crm';
import { one, q } from '@/lib/db';
import { addDays } from '@/lib/money';
import { ageOn, cutoffFor, levelCodeForDob } from '@/lib/placement';

export const dynamic = 'force-dynamic';

type Lead = {
  id: number; reference: string; created_at: string; source: string; stage: Stage; owner: string;
  guardian_name: string; guardian_phone: string; relationship: string; child_name: string; child_dob: string; thai_national: boolean;
  intended_start: string; sibling_child_code: string | null; decision_by: string | null; visit_date: string | null; next_follow_up: string | null;
  lost_reason: string | null; lost_to_school: string | null; notes: string | null; application_id: number | null; application_ref: string | null;
};

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ err?: string }> }) {
  const user = await guard('crm');
  const { id } = await params;
  const { err } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const lead = await one<Lead>(
    `select l.*, a.reference as application_ref from lead l left join application a on a.id = l.application_id
      where l.id = $1 and l.entity_id = $2`, [Number(id), entity.id]);
  if (!lead) notFound();

  const priorities = await q<{ code: string }>('select code from lead_priority where lead_id = $1 order by rank', [lead.id]);
  const schools = await q<{ school_name: string; status: string }>('select school_name, status from lead_school where lead_id = $1 order by id', [lead.id]);
  const activity = await q<{ at: string; kind: string; detail: string }>('select at, kind, detail from lead_activity where lead_id = $1 order by id desc', [lead.id]);

  const cutoff = cutoffFor(lead.intended_start);
  const level = levelCodeForDob(lead.child_dob, cutoff);
  const lost = lead.stage === 'lost';
  const closed = lost || lead.stage === 'enrolled';
  const reached = lost ? -1 : STAGES.indexOf(lead.stage as (typeof STAGES)[number]);
  const canRegister = !closed && lead.stage !== 'applied';

  return (
    <>
      <p className="small"><Link href="/crm">← CRM</Link></p>
      <h1>{lead.child_name} <span className="muted">{lead.reference}</span> <LeadStage stage={lead.stage} /></h1>
      <p className="sub">{entity.name_en} · enquiry from {lead.source} on {lead.created_at.slice(0, 10)} · handled by {lead.owner}</p>
      {err && <div className="err">{err}</div>}

      <ol className="timeline">
        {STAGES.map((s, i) => (
          <li key={s} className={lost ? '' : i < reached || lead.stage === 'enrolled' ? 'done' : i === reached ? 'now' : ''}>
            <div className="step">Step {i + 1}</div><div className="what">{STAGE_LABEL[s]}</div>
          </li>
        ))}
      </ol>
      {lost && <div className="err" style={{ marginTop: 14 }}>Lost: {lead.lost_reason}{lead.lost_to_school ? `, to ${lead.lost_to_school}` : ''}</div>}

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="panel">
          <h2>Family</h2>
          <dl className="kv">
            <dt>Guardian</dt><dd>{lead.guardian_name} ({lead.relationship}) · {lead.guardian_phone}</dd>
            <dt>Child</dt><dd>{lead.child_name}</dd>
            <dt>Date of birth</dt><dd>{lead.child_dob} · age {ageOn(lead.child_dob, cutoff)} on {cutoff}</dd>
            <dt>Level</dt><dd>{level ?? 'outside the age range'}</dd>
            <dt>Intended start</dt><dd>{lead.intended_start}</dd>
            <dt>Thai national</dt><dd>{lead.thai_national ? 'Yes' : 'No'}</dd>
            <dt>Sibling code</dt><dd>{lead.sibling_child_code ?? 'none'}</dd>
            <dt>School visit</dt><dd>{lead.visit_date ?? 'not booked'}</dd>
            <dt>Next follow-up</dt>
            <dd>{lead.next_follow_up ? <>{lead.next_follow_up} {!closed && lead.next_follow_up <= today && <span className="pill bad">due</span>}</> : 'none'}</dd>
            <dt>Notes</dt><dd>{lead.notes ?? 'none'}</dd>
          </dl>
        </div>

        <div className="panel">
          <h2>Next step</h2>
          {lead.application_id && (
            <p>
              Application <Link href={`/applications/${lead.application_id}`}>{lead.application_ref}</Link>{' '}
              {lead.stage === 'enrolled' ? 'was accepted and the child is placed.' : 'is with admissions for review.'}
            </p>
          )}
          {canRegister && (
            <>
              <p style={{ marginTop: 0 }}>
                <Link href={`/register?lead=${lead.id}`} className="btn">Start registration, prefilled</Link>
              </p>
              <p className="muted small">
                Opens the parent form with this family&apos;s details filled in. In the real system the link goes to the parent on LINE,
                because only the parent can give consent. Submitting it moves this enquiry to Applied.
              </p>
              <div className="row" style={{ margin: '12px 0' }}>
                {canSetStage(lead.stage, 'contacted') && (
                  <form action={leadStageAction}>
                    <input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="stage" value="contacted" />
                    <button className="btn ghost">Mark contacted</button>
                  </form>
                )}
                {canSetStage(lead.stage, 'visited') && (
                  <form action={leadStageAction}>
                    <input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="stage" value="visited" />
                    <button className="btn ghost">Mark visited</button>
                  </form>
                )}
              </div>
              {canSetStage(lead.stage, 'visit_booked') && (
                <form action={leadStageAction} className="row" style={{ marginBottom: 12 }}>
                  <input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="stage" value="visit_booked" />
                  <input type="date" name="visitDate" className="date" defaultValue={addDays(today, 5)} required />
                  <button className="btn ghost">Book a school visit</button>
                </form>
              )}
            </>
          )}
          {!closed && (
            <form action={leadStageAction} className="row">
              <input type="hidden" name="leadId" value={lead.id} /><input type="hidden" name="stage" value="lost" />
              <select name="lostReason" className="pick" defaultValue="" required>
                <option value="" disabled>Reason lost</option>
                {LOST_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
              <select name="lostTo" className="pick" defaultValue="">
                <option value="">Lost to (optional)</option>
                {schools.map((s) => <option key={s.school_name}>{s.school_name}</option>)}
              </select>
              <button className="btn danger">Mark lost</button>
            </form>
          )}
          {closed && !lead.application_id && <p className="muted">This enquiry is closed.</p>}
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="panel">
          <h2>Questionnaire</h2>
          {priorities.length === 0 && schools.length === 0 && <p className="muted" style={{ marginTop: 0 }}>Not asked yet.</p>}
          <dl className="kv" style={{ marginBottom: 14 }}>
            {priorities.flatMap((p, i) => [<dt key={`t${i}`}>Priority {i + 1}</dt>, <dd key={`d${i}`}>{PRIORITIES[p.code] ?? p.code}</dd>])}
            {schools.flatMap((s, i) => [<dt key={`st${i}`}>{SCHOOL_STATUS[s.status]}</dt>, <dd key={`sd${i}`}>{s.school_name}</dd>])}
            {lead.decision_by && <><dt>Decides by</dt><dd>{lead.decision_by}</dd></>}
          </dl>
          {!closed && (
            <details>
              <summary className="muted small">Fill in or change the questionnaire</summary>
              <form action={saveQuestionnaireAction} className="form" style={{ marginTop: 12 }}>
                <input type="hidden" name="leadId" value={lead.id} />
                <QuestionnaireFields value={{ priorities: priorities.map((p) => p.code), schools, decisionBy: lead.decision_by }} />
                <div><button className="btn">Save questionnaire</button></div>
              </form>
            </details>
          )}
        </div>

        <div className="panel">
          <h2>Activity</h2>
          {!closed && (
            <form action={leadNoteAction} style={{ marginBottom: 14 }}>
              <input type="hidden" name="leadId" value={lead.id} />
              <div className="row">
                <input type="text" name="note" className="reason" placeholder="Note from a call or chat" />
                <input type="date" name="followUp" className="date" title="Next follow-up" />
                <button className="btn ghost">Add</button>
              </div>
            </form>
          )}
          {activity.map((a, i) => (
            <div key={i} style={{ padding: '6px 0', borderTop: i ? '1px solid var(--line)' : undefined }}>
              <div className="small muted">{a.at.slice(0, 16)}</div>
              <div>{a.detail}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
