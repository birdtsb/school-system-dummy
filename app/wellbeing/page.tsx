import Link from 'next/link';
import { reportIncidentAction, saveClassGrowthAction } from '../wellbeing-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { healthClassIds, INCIDENT_CATEGORY, SEVERITY } from '@/lib/wellbeing';

export const dynamic = 'force-dynamic';

const TABS = ['incidents', 'report', 'alerts', 'growth'] as const;
type Inc = { id: number; number: string; occurred_on: string; child_id: number; child: string; class_name: string | null; category: string; severity: string; location: string; parent_informed: boolean; status: string; reported_by: string };
type Alert = { id: number; name: string; nickname: string | null; class_name: string; allergies: string | null; conditions: string | null; medications: string | null; dietary: string | null; medical_notes: string | null };
type Growth = { id: number; name: string; code: string; height_cm: number | null; weight_kg: number | null; last_date: string | null; today_h: number | null; today_w: number | null };

export default async function Wellbeing({ searchParams }: { searchParams: Promise<{ tab?: string; class?: string; show?: string; date?: string; msg?: string; err?: string }> }) {
  const user = await guard('wellbeing');
  const sp = await searchParams;
  const tab = pickTab(sp.tab, TABS);
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const mine = await healthClassIds(await getDb(), user, year.id); // null: every class
  const classes = (await q<{ id: number; name: string }>(
    'select cl.id, cl.name from class cl join level l on l.id = cl.level_id where cl.entity_id = $1 and cl.year_id = $2 order by l.sort, cl.name', [entity.id, year.id]))
    .filter((c) => !mine || mine.includes(c.id));
  const classIds = classes.map((c) => c.id);
  const kids = await q<{ id: number; name: string; class_name: string }>(
    `select c.id, c.name, cy.class_name from child c join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.entity_id = $1 and cy.class_id = any($3::int[]) order by cy.class_name, c.name`, [entity.id, year.id, classIds]);

  const incidents = await q<Inc>(
    `select i.id, i.number, i.occurred_on, i.child_id, c.name as child, cy.class_name, i.category, i.severity, i.location, i.parent_informed, i.status, i.reported_by
       from incident i join child c on c.id = i.child_id left join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where i.entity_id = $1 and ($3::int[] is null or cy.class_id = any($3::int[]) or i.reported_by_id = $4) order by (i.status = 'open') desc, i.occurred_on desc, i.id desc limit 100`,
    [entity.id, year.id, mine, user.id]);
  const open = incidents.filter((i) => i.status === 'open');
  const shown = sp.show === 'all' ? incidents : open;

  const alerts = tab === 'alerts' ? await q<Alert>(
    `select c.id, c.name, c.nickname, cy.class_name, h.allergies, h.conditions, h.medications, h.dietary, c.medical_notes
       from child c join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active' left join health_profile h on h.child_id = c.id
      where c.entity_id = $1 and cy.class_id = any($3::int[])
        and (c.medical_notes is not null or h.allergies is not null or h.conditions is not null or h.medications is not null or h.dietary is not null)
      order by cy.class_name, c.name`, [entity.id, year.id, classIds]) : [];

  const growthClass = classes.find((c) => c.id === Number(sp.class)) ?? classes[0];
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? sp.date! : today;
  const growth = tab === 'growth' && growthClass ? await q<Growth>(
    `select c.id, c.name, c.code, g.height_cm::float as height_cm, g.weight_kg::float as weight_kg, g.log_date as last_date,
            t.height_cm::float as today_h, t.weight_kg::float as today_w
       from enrolment e join child c on c.id = e.child_id
       left join lateral (select height_cm, weight_kg, log_date from health_log where child_id = c.id and kind = 'growth' and log_date < $2::date order by log_date desc limit 1) g on true
       left join lateral (select height_cm, weight_kg from health_log where child_id = c.id and kind = 'growth' and log_date = $2::date limit 1) t on true
      where e.class_id = $1 and e.status = 'active' order by c.name`, [growthClass.id, date]) : [];

  return (
    <>
      <h1>Health and incidents</h1>
      <p className="sub">School {entity.code} · {year.name} · {mine ? `your classes: ${classes.map((c) => c.name).join(', ') || 'none'}` : 'every class'} · finance and HR cannot open these records</p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}
      <Tabs base="/wellbeing" current={tab} tabs={[
        { key: 'incidents', label: 'Incidents', count: open.length || null }, { key: 'report', label: 'Report an incident' },
        { key: 'alerts', label: 'Allergies and conditions' }, { key: 'growth', label: 'Height and weight' },
      ]} />

      {tab === 'incidents' && (
        <div className="panel scroll">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>{sp.show === 'all' ? 'Every incident' : 'Open incidents'}</h2>
            {sp.show === 'all' ? <Link href="/wellbeing?tab=incidents">Open only</Link> : <Link href="/wellbeing?tab=incidents&show=all">Show closed too ({incidents.length - open.length})</Link>}
          </div>
          {shown.length === 0 ? <p className="muted">Nothing open.</p> : (
            <table style={{ marginTop: 10 }}>
              <thead><tr><th>Report</th><th>Date</th><th>Child</th><th>What</th><th>How serious</th><th>Parent told</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.id}>
                    <td><Link href={`/wellbeing/incidents/${i.id}`}>{i.number}</Link><div className="muted small">{i.reported_by}</div></td><td>{i.occurred_on}</td>
                    <td><Link href={`/children/${i.child_id}?tab=health`}>{i.child}</Link><div className="muted small">{i.class_name ?? ''}</div></td>
                    <td>{INCIDENT_CATEGORY[i.category]}<div className="muted small">{i.location}</div></td>
                    <td><span className={`pill sev-${i.severity}`}>{SEVERITY[i.severity]}</span></td>
                    <td>{i.parent_informed ? <span className="pill good">yes</span> : <span className="pill bad">not yet</span>}</td>
                    <td>{i.status === 'open' ? <span className="pill warn">open</span> : <span className="pill">closed</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'report' && (
        <form action={reportIncidentAction} className="form wide">
          <fieldset>
            <legend>1. Who, when and where</legend>
            <div className="fields">
              <label>Child
                <select name="childId" required defaultValue="">
                  <option value="" disabled>Choose the child</option>
                  {kids.map((k) => <option key={k.id} value={k.id}>{k.class_name} · {k.name}</option>)}
                </select>
              </label>
              <label>Date<input type="date" name="date" defaultValue={today} required /></label>
              <label>Time<input type="text" name="time" placeholder="10:30" /></label>
              <label>Where<input type="text" name="location" placeholder="e.g. playground, classroom K1/1" required /></label>
            </div>
          </fieldset>
          <fieldset>
            <legend>2. What happened</legend>
            <div className="fields">
              <label>Category<select name="category">{Object.entries(INCIDENT_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>How serious<select name="severity">{Object.entries(SEVERITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </div>
            <label style={{ marginTop: 12 }}>Description, as seen<textarea name="description" required /></label>
            <label style={{ marginTop: 12 }}>What was done at the time<textarea name="actionTaken" required /></label>
            <label style={{ marginTop: 12 }}>Witnesses<input type="text" name="witnesses" placeholder="Staff or others who saw it" /></label>
          </fieldset>
          <fieldset>
            <legend>3. Parent and follow-up</legend>
            <label className="check"><input type="checkbox" name="parentInformed" /><span>The parent has already been told</span></label>
            <div className="fields" style={{ marginTop: 8 }}>
              <label>How they were told<input type="text" name="parentHow" placeholder="e.g. phoned mother at 11:00" /></label>
              <label>Follow-up needed<input type="text" name="followUp" placeholder="e.g. check the bruise tomorrow" /></label>
            </div>
          </fieldset>
          <div><button className="btn">Record the incident</button> <span className="muted small">It stays open until the parent has been told and the office closes it.</span></div>
        </form>
      )}

      {tab === 'alerts' && (
        <div className="panel scroll">
          <h2>Children with an allergy, condition, medication or diet to know about</h2>
          {alerts.length === 0 ? <p className="muted">None recorded for {mine ? 'your classes' : 'this school'}.</p> : (
            <table>
              <thead><tr><th>Class</th><th>Child</th><th>Allergies</th><th>Conditions</th><th>Medication</th><th>Diet</th></tr></thead>
              <tbody>
                {alerts.map((a) => (
                  <tr key={a.id}>
                    <td>{a.class_name}</td>
                    <td><Link href={`/children/${a.id}?tab=health`}>{a.name}</Link>{a.nickname && <span className="muted"> “{a.nickname}”</span>}</td>
                    <td>{a.allergies ? <strong>{a.allergies}</strong> : a.medical_notes ? <span className="muted">from registration: {a.medical_notes}</span> : ''}</td>
                    <td>{a.conditions ?? ''}</td><td>{a.medications ?? ''}</td><td>{a.dietary ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>Open a child to see the whole record. Print this list for the kitchen and the first-aid box with the browser&apos;s print.</p>
        </div>
      )}

      {tab === 'growth' && (
        !growthClass ? <div className="panel">You have no class.</div> : (
          <>
            <div className="row" style={{ marginBottom: 14 }}>
              {classes.map((c) => <Link key={c.id} href={`/wellbeing?tab=growth&class=${c.id}&date=${date}`} className={`btn small ${c.id === growthClass.id ? '' : 'ghost'}`}>{c.name}</Link>)}
            </div>
            <form action={saveClassGrowthAction} className="panel scroll">
              <input type="hidden" name="classId" value={growthClass.id} />
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h2 style={{ margin: 0 }}>{growthClass.name}: height and weight</h2>
                <label className="row" style={{ gap: 8 }}>Date of the check <input type="date" name="date" className="date" defaultValue={date} /></label>
              </div>
              <table style={{ marginTop: 10 }}>
                <thead><tr><th>Child</th><th className="num">Last height (cm)</th><th className="num">Last weight (kg)</th><th>Checked on</th><th>Height (cm)</th><th>Weight (kg)</th></tr></thead>
                <tbody>
                  {growth.map((g) => (
                    <tr key={g.id}>
                      <td><Link href={`/children/${g.id}?tab=health`}>{g.name}</Link></td>
                      <td className="num">{g.height_cm ?? ''}</td><td className="num">{g.weight_kg ?? ''}</td><td className="muted">{g.last_date ?? 'never'}</td>
                      <td><input type="text" name={`h_${g.id}`} defaultValue={g.today_h ?? ''} style={{ width: 80 }} inputMode="decimal" aria-label={`Height of ${g.name}`} /></td>
                      <td><input type="text" name={`w_${g.id}`} defaultValue={g.today_w ?? ''} style={{ width: 80 }} inputMode="decimal" aria-label={`Weight of ${g.name}`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="row" style={{ marginTop: 12 }}><button className="btn">Save the check</button><span className="muted small">Rows left blank are skipped. Saving again for the same date replaces it.</span></div>
            </form>
          </>
        )
      )}
    </>
  );
}
