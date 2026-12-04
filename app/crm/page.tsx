import Link from 'next/link';
import { guard } from '@/lib/auth';
import { LeadStage } from '@/components/StatusPill';
import { currentEntity, demoToday } from '@/lib/context';
import { conversionRate, PRIORITIES, scorePriorities, STAGE_LABEL, STAGES, type Stage } from '@/lib/crm';
import { q } from '@/lib/db';
import { cutoffFor, levelCodeForDob } from '@/lib/placement';

export const dynamic = 'force-dynamic';

type Lead = {
  id: number; reference: string; stage: Stage; source: string; owner: string; guardian_name: string; child_name: string; child_dob: string;
  intended_start: string; next_follow_up: string | null; visit_date: string | null; top_priority: string | null; schools: string | null;
  lost_reason: string | null; lost_to_school: string | null;
};

export default async function Crm({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const user = await guard('crm');
  const { stage } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();

  const leads = await q<Lead>(
    `select l.id, l.reference, l.stage, l.source, l.owner, l.guardian_name, l.child_name, l.child_dob, l.intended_start, l.next_follow_up, l.visit_date,
            l.lost_reason, l.lost_to_school,
            (select code from lead_priority p where p.lead_id = l.id and p.rank = 1) as top_priority,
            (select string_agg(s.school_name, ', ' order by s.id) from lead_school s where s.lead_id = l.id) as schools
       from lead l where l.entity_id = $1 order by l.created_at desc, l.id desc`, [entity.id]);
  const priorities = await q<{ code: string; rank: number }>(
    'select p.code, p.rank from lead_priority p join lead l on l.id = p.lead_id where l.entity_id = $1', [entity.id]);
  const schools = await q<{ school_name: string; mentions: number; applied: number; lost_to: number }>(
    `select s.school_name, count(*) as mentions, count(*) filter (where s.status = 'applied') as applied,
            (select count(*) from lead x where x.entity_id = $1 and x.lost_to_school = s.school_name) as lost_to
       from lead_school s join lead l on l.id = s.lead_id where l.entity_id = $1
      group by s.school_name order by 2 desc, 1`, [entity.id]);
  const sources = await q<{ source: string; leads: number; converted: number }>(
    `select source, count(*) as leads, count(*) filter (where stage in ('applied', 'enrolled')) as converted
       from lead where entity_id = $1 group by source order by 2 desc, 1`, [entity.id]);
  const lost = await q<{ lost_reason: string; n: number }>(
    "select lost_reason, count(*) as n from lead where entity_id = $1 and stage = 'lost' group by lost_reason order by 2 desc, 1", [entity.id]);

  const counts: Partial<Record<Stage, number>> = {};
  for (const l of leads) counts[l.stage] = (counts[l.stage] ?? 0) + 1;
  const open = (s: Stage) => !['applied', 'enrolled', 'lost'].includes(s);
  const due = leads.filter((l) => open(l.stage) && l.next_follow_up && l.next_follow_up <= today);
  const shown = stage ? leads.filter((l) => l.stage === stage) : leads;
  const scored = scorePriorities(priorities);
  const topScore = scored[0]?.score ?? 1;

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>CRM</h1>
        <Link href="/crm/new" className="btn">Record an enquiry</Link>
      </div>
      <p className="sub">
        School {entity.code} · {leads.length} prospective families · {conversionRate(counts)}% reached registration · every name and school here is invented
      </p>

      <div className="cards stages">
        {[...STAGES, 'lost' as Stage].map((s) => (
          <Link href={stage === s ? '/crm' : `/crm?stage=${s}`} key={s} className="card" style={{ color: 'inherit', textDecoration: 'none', borderColor: stage === s ? 'var(--accent)' : undefined }}>
            <div className="k">{STAGE_LABEL[s]}</div>
            <div className="v">{counts[s] ?? 0}</div>
          </Link>
        ))}
      </div>

      {due.length > 0 && !stage && (
        <div className="panel">
          <h2>Follow-ups due ({due.length})</h2>
          {due.map((l) => (
            <div className="row" key={l.id} style={{ padding: '4px 0' }}>
              <span className="pill bad">{l.next_follow_up}</span>
              <Link href={`/crm/${l.id}`}>{l.child_name}</Link>
              <span className="muted">{l.guardian_name} · {STAGE_LABEL[l.stage]} · {l.owner}</span>
            </div>
          ))}
        </div>
      )}

      <div className="panel scroll">
        <h2>{stage ? `${STAGE_LABEL[stage as Stage] ?? stage} (${shown.length})` : 'All enquiries'}</h2>
        <table>
          <thead>
            <tr><th>Reference</th><th>Child</th><th>Level</th><th>Start</th><th>Guardian</th><th>Source</th><th>Stage</th><th>Top priority</th><th>Other schools</th><th>Follow-up</th></tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id}>
                <td><Link href={`/crm/${l.id}`}>{l.reference}</Link></td>
                <td>{l.child_name}</td>
                <td>{levelCodeForDob(l.child_dob, cutoffFor(l.intended_start)) ?? ''}</td>
                <td>{l.intended_start}</td>
                <td>{l.guardian_name}</td>
                <td>{l.source}</td>
                <td><LeadStage stage={l.stage} /></td>
                <td>{l.top_priority ? PRIORITIES[l.top_priority] : <span className="muted">not asked</span>}</td>
                <td className="muted">{l.schools ?? ''}</td>
                <td>{l.stage === 'lost' ? <span className="muted">{l.lost_reason}</span> : l.next_follow_up ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pair">
        <div className="panel scroll">
          <h2>What families care about</h2>
          <table>
            <thead><tr><th>Priority</th><th className="num">Ranked first</th><th className="num">Mentions</th><th>Weighted score</th></tr></thead>
            <tbody>
              {scored.map((p) => (
                <tr key={p.code}>
                  <td>{PRIORITIES[p.code] ?? p.code}</td><td className="num">{p.first}</td><td className="num">{p.mentions}</td>
                  <td><div className="row"><div className="bar" style={{ flex: 1 }}><span style={{ width: `${(p.score / topScore) * 100}%` }} /></div><span className="small muted">{p.score}</span></div></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ marginBottom: 0 }}>First choice scores 3, second 2, third 1.</p>
        </div>

        <div className="panel scroll">
          <h2>Other schools families mention</h2>
          <table>
            <thead><tr><th>School</th><th className="num">Mentions</th><th className="num">Applied there</th><th className="num">Lost to</th></tr></thead>
            <tbody>
              {schools.map((s) => (
                <tr key={s.school_name}><td>{s.school_name}</td><td className="num">{s.mentions}</td><td className="num">{s.applied}</td><td className="num">{s.lost_to || ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel scroll">
          <h2>Where enquiries come from</h2>
          <table>
            <thead><tr><th>Source</th><th className="num">Enquiries</th><th className="num">Reached registration</th></tr></thead>
            <tbody>
              {sources.map((s) => <tr key={s.source}><td>{s.source}</td><td className="num">{s.leads}</td><td className="num">{s.converted}</td></tr>)}
            </tbody>
          </table>
        </div>

        <div className="panel scroll">
          <h2>Why enquiries are lost</h2>
          {lost.length === 0 ? <p className="muted">None lost.</p> : (
            <table>
              <thead><tr><th>Reason</th><th className="num">Enquiries</th></tr></thead>
              <tbody>{lost.map((r) => <tr key={r.lost_reason}><td>{r.lost_reason}</td><td className="num">{r.n}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
