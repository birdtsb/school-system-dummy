import Link from 'next/link';
import { notFound } from 'next/navigation';
import { issueLetterAction, moveChildAction, recordExitAction } from '../../actions';
import { canSeeChild } from '@/lib/access';
import { guard } from '@/lib/auth';
import { currentYear, demoToday, entities } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { LETTER_KINDS } from '@/lib/students';
import { addHealthLogAction, saveHealthProfileAction } from '../../wellbeing-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { getDb } from '@/lib/db';
import { canSeeChildHealth, INCIDENT_CATEGORY, LOG_KIND, SEVERITY } from '@/lib/wellbeing';

export const dynamic = 'force-dynamic';

type Child = {
  id: number; entity_id: number; family_id: number; code: string; name: string; nickname: string | null; dob: string; gender: string | null;
  nationality: string | null; id_number: string | null; blood_type: string | null; previous_school: string | null; subsidy_eligible: boolean;
  sibling_rank: number; medical_notes: string | null; external: boolean; exit_date: string | null; exit_reason: string | null; exit_destination: string | null;
  family: string; address: string | null; class_id: number | null; class_name: string | null; level_id: number | null; joined_date: string | null; entry: string | null;
};
type History = { year: string; class: string; level: string; start_date: string; end_date: string | null; status: string; reason: string | null };
type ClassRow = { id: number; name: string; level_id: number; level: string; capacity: number; enrolled: number; tuition: number };
type Inv = { id: number; number: string; kind: string; term: string; total: number; paid: number; status: string };
type Event = { date: string; what: string; detail?: string };

const STATUS: Record<string, string> = { active: 'current', moved: 'moved out', completed: 'completed', withdrawn: 'left' };

export default async function ChildPortfolio({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ err?: string; msg?: string; tab?: string }> }) {
  const user = await guard('home');
  const { id } = await params;
  const { err, msg, tab: tabParam } = await searchParams;
  if (!(await canSeeChild(user, Number(id)))) notFound();
  const year = await currentYear();
  const today = await demoToday();

  const child = await one<Child>(
    `select c.*, f.name || ' (' || f.code || ')' as family, f.address,
            cy.class_id, cy.class_name, cy.level_id, cy.joined_date,
            (select min(start_date)::text from enrolment where child_id = c.id) as entry
       from child c
       join family f on f.id = c.family_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.id = $1`, [Number(id), year.id]);
  if (!child) notFound();
  const entity = (await entities()).find((e) => e.id === child.entity_id)!;

  const canEdit = ['owner', 'director', 'admin'].includes(user.role);
  const showMoney = user.role !== 'teacher';
  const showMedical = user.role !== 'finance';
  const showHealth = await canSeeChildHealth(await getDb(), user, child.id);
  const tabKeys = ['profile', 'journey', 'programmes', ...(showMoney ? ['billing'] : []), ...(showHealth ? ['health'] : [])] as string[];
  const tab = pickTab(tabParam, tabKeys);
  const profile = showHealth ? await one<{ allergies: string | null; conditions: string | null; medications: string | null; dietary: string | null; doctor: string | null; hospital: string | null; insurance: string | null; vaccinations: string | null; notes: string | null; updated_by: string | null; updated_on: string | null }>(
    'select * from health_profile where child_id = $1', [child.id]) : null;
  const healthLog = showHealth && tab === 'health' ? await q<{ id: number; log_date: string; kind: string; detail: string; height_cm: number | null; weight_kg: number | null; temperature: number | null; action: string | null; recorded_by: string }>(
    'select id, log_date, kind, detail, height_cm::float as height_cm, weight_kg::float as weight_kg, temperature::float as temperature, action, recorded_by from health_log where child_id = $1 order by log_date desc, id desc', [child.id]) : [];
  const incidents = showHealth ? await q<{ id: number; number: string; occurred_on: string; category: string; severity: string; status: string; parent_informed: boolean }>(
    'select id, number, occurred_on, category, severity, status, parent_informed from incident where child_id = $1 order by occurred_on desc, id desc', [child.id]) : [];
  const alert = showHealth ? [profile?.allergies && `Allergy: ${profile.allergies}`, profile?.conditions && `Condition: ${profile.conditions}`, profile?.medications && `Medication: ${profile.medications}`].filter(Boolean).join(' · ') : '';
  const officeHealth = showHealth && user.role !== 'teacher';

  const parents = await q<{ name: string; relationship: string; phone: string; email: string | null; occupation: string | null; nationality: string | null }>(
    'select name, relationship, phone, email, occupation, nationality from guardian where family_id = $1 order by id', [child.family_id]);
  const emergency = await q<{ name: string; relationship: string; phone: string; authorised_pickup: boolean }>(
    'select name, relationship, phone, authorised_pickup from emergency_contact where child_id = $1 order by id', [child.id]);
  const siblings = await q<{ id: number; name: string; class_name: string | null }>(
    `select c.id, c.name, cy.class_name from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $3 and cy.status = 'active'
      where c.family_id = $1 and c.id <> $2 order by c.id`, [child.family_id, child.id, year.id]);
  const history = await q<History>(
    `select y.name as year, cl.name as class, l.name as level, e.start_date, e.end_date, e.status, e.reason
       from enrolment e join class cl on cl.id = e.class_id join level l on l.id = cl.level_id join academic_year y on y.id = e.year_id
      where e.child_id = $1 order by e.start_date, e.id`, [child.id]);
  const classes = await q<ClassRow>(
    `select cl.id, cl.name, cl.level_id, l.name as level, cl.capacity,
            (select count(*) from enrolment e where e.class_id = cl.id and e.status = 'active') as enrolled,
            (select p.amount from price_list p join fee_item f on f.id = p.fee_item_id and f.code = 'TUITION'
              where p.entity_id = cl.entity_id and p.year_id = cl.year_id and p.level_id = cl.level_id) as tuition
       from class cl join level l on l.id = cl.level_id
      where cl.entity_id = $1 and cl.year_id = $2 order by l.sort, cl.name`, [entity.id, year.id]);
  const invoices = showMoney ? await q<Inv>(
    `select i.id, i.number, i.kind, y.name || ' ' || t.name as term, i.total, i.status,
            coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)::bigint as paid
       from invoice i join term t on t.id = i.term_id join academic_year y on y.id = t.year_id
      where i.child_id = $1 order by i.id`, [child.id]) : [];
  const clubs = await q<{ slot_id: number; club: string; weekday: number; start_time: string; status: string; start_date: string; end_date: string | null; term: string }>(
    `select s.id as slot_id, c.name as club, s.weekday, s.start_time, e.status, e.start_date, e.end_date, y.name || ' ' || t.name as term
       from club_enrolment e join club_slot s on s.id = e.slot_id join club c on c.id = s.club_id
       join term t on t.id = s.term_id join academic_year y on y.id = t.year_id
      where e.child_id = $1 order by e.created_at, e.id`, [child.id]);
  const att = await one<{ present: number; late: number; absent: number; on_leave: number }>(
    `select count(*) filter (where a.status = 'present') as present, count(*) filter (where a.status = 'late') as late,
            count(*) filter (where a.status = 'absent') as absent, count(*) filter (where a.status = 'leave') as on_leave
       from student_attendance a join class cl on cl.id = a.class_id where a.child_id = $1 and cl.year_id = $2`, [child.id, year.id]);
  const letters = await q<{ id: number; number: string; title: string; issued_on: string; purpose: string; issued_by: string }>(
    'select id, number, title, issued_on, purpose, issued_by from letter where child_id = $1 order by id desc', [child.id]);
  const origin = await one<{ lead_ref: string | null; lead_at: string | null; source: string | null; app_ref: string; submitted_at: string; decided_at: string | null }>(
    `select l.reference as lead_ref, l.created_at as lead_at, l.source, a.reference as app_ref, a.submitted_at, a.decided_at
       from application a left join lead l on l.id = a.lead_id where a.child_id = $1`, [child.id]);
  const decisions = await q<{ decided_at: string; action: string; year: string }>(
    `select d.decided_at, d.action, y.name as year from progression_decision d join academic_year y on y.id = d.to_year_id where d.child_id = $1`, [child.id]);
  const director = await one<{ name: string }>("select name from staff where entity_id = $1 and position = 'School director' and active limit 1", [entity.id]);

  // The journey from first contact to exit, in date order.
  const events: Event[] = [];
  if (origin?.lead_at) events.push({ date: origin.lead_at, what: 'First enquiry', detail: `${origin.source}, ${origin.lead_ref}` });
  if (origin) events.push({ date: origin.submitted_at, what: 'Application submitted', detail: origin.app_ref });
  if (origin?.decided_at) events.push({ date: origin.decided_at, what: 'Accepted and placed' });
  history.forEach((h, i) => events.push({
    date: h.start_date,
    what: i === 0 ? `First day at school, in ${h.class}` : h.reason === 'Year-end progression' ? `Started ${h.year} in ${h.class}` : `Joined ${h.class}`,
    detail: i === 0 ? h.year : h.reason ?? undefined,
  }));
  decisions.forEach((d) => events.push({ date: d.decided_at, what: `Year-end decision for ${d.year}: ${d.action}` }));
  clubs.filter((c) => c.status !== 'waitlisted').forEach((c) => events.push({ date: c.start_date, what: `Joined ${c.club} club`, detail: c.term }));
  letters.forEach((l) => events.push({ date: l.issued_on, what: `Letter issued: ${l.title}`, detail: l.number }));
  if (child.exit_date) events.push({ date: child.exit_date, what: 'Left the school', detail: [child.exit_reason, child.exit_destination && `to ${child.exit_destination}`].filter(Boolean).join(', ') });
  events.sort((a, b) => a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)));

  const billed = invoices.reduce((s, i) => s + i.total, 0);
  const paid = invoices.reduce((s, i) => s + i.paid, 0);
  const marked = att.present + att.late + att.absent + att.on_leave;
  const currentTuition = classes.find((c) => c.id === child.class_id)?.tuition ?? 0;
  const levels = [...new Map(classes.map((c) => [c.level_id, c.level])).entries()];

  return (
    <>
      <p className="small noprint">
        <Link href="/explore">Schools</Link> › <Link href={`/explore/school/${entity.id}`}>School {entity.code}</Link>
        {child.class_id && <> › <Link href={`/explore/class/${child.class_id}`}>{child.class_name}</Link></>} › {child.name}
      </p>
      <div className="row" style={{ gap: 14 }}>
        <div className="avatar big">{child.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</div>
        <div>
          <h1>{child.name} {child.nickname && <span className="muted">“{child.nickname}”</span>} <span className="muted small">{child.code}</span></h1>
          <p className="sub" style={{ margin: 0 }}>
            {entity.name_en} ·{' '}
            {child.exit_date ? <span className="pill bad">left on {child.exit_date}</span>
              : child.class_name ? <>{child.class_name} in {year.name}</> : child.external ? <span className="pill warn">programmes only, not a student</span> : <>not enrolled in {year.name}</>}
          </p>
        </div>
      </div>
      {err && <div className="err" style={{ marginTop: 14 }}>{err}</div>}
      {msg && <div className="msg" style={{ marginTop: 14 }}>{msg}</div>}
      {alert && <div className="alert-strip" style={{ marginTop: 14 }}>{alert}</div>}

      <div className="cards" style={{ marginTop: 18 }}>
        <div className="card"><div className="k">At the school since</div><div className="v" style={{ fontSize: 18 }}>{child.entry ?? 'not started'}</div><div className="n">{history.length} class placements</div></div>
        <div className="card">
          <div className="k">Attendance, {year.name}</div><div className="v">{marked ? `${Math.round(((att.present + att.late) / marked) * 100)}%` : 'n/a'}</div>
          <div className="n">{marked ? `${att.absent} absent, ${att.late} late, ${att.on_leave} on leave of ${marked} days` : 'no registers taken yet'}</div>
        </div>
        <div className="card"><div className="k">Clubs</div><div className="v">{clubs.filter((c) => c.status === 'enrolled').length}</div><div className="n">current places</div></div>
        {showMoney && <div className="card"><div className="k">Balance outstanding</div><div className="v">{fmt(billed - paid)}</div><div className="n">THB {fmt(paid)} paid of {fmt(billed)}</div></div>}
        <div className="card"><div className="k">Letters issued</div><div className="v">{letters.length}</div><div className="n">certified by the school</div></div>
      </div>

      <Tabs base={`/children/${child.id}`} current={tab} tabs={[
        { key: 'profile', label: 'Child and family' }, { key: 'journey', label: 'Journey, classes and letters' },
        { key: 'programmes', label: 'Programmes', count: clubs.filter((c) => c.status === 'enrolled').length || null },
        ...(showMoney ? [{ key: 'billing', label: 'Billing' }] : []),
        ...(showHealth ? [{ key: 'health', label: 'Health and incidents', count: incidents.filter((i) => i.status === 'open').length || null }] : []),
      ]} />

      {tab === 'profile' && (
      <div className="grid2">
        <div className="panel">
          <h2>Child</h2>
          <dl className="kv">
            <dt>Date of birth</dt><dd>{child.dob}</dd>
            <dt>Gender</dt><dd>{child.gender ?? 'not recorded'}</dd>
            <dt>Nationality</dt><dd>{child.nationality ?? 'not recorded'}</dd>
            <dt>ID or passport</dt><dd>{child.id_number ?? 'not recorded'}</dd>
            <dt>Blood type</dt><dd>{child.blood_type ?? 'not recorded'}</dd>
            <dt>Previous school</dt><dd>{child.previous_school ?? 'none'}</dd>
            <dt>Subsidy</dt><dd>{child.subsidy_eligible ? 'Eligible' : 'Not eligible'}</dd>
            <dt>Medical notes</dt><dd>{showMedical ? child.medical_notes ?? 'none' : <span className="muted">restricted to assigned staff</span>}</dd>
          </dl>
        </div>
        <div className="panel">
          <h2>Family</h2>
          <dl className="kv">
            <dt>Family</dt><dd>{['owner', 'director', 'finance'].includes(user.role) ? <Link href={`/families/${child.family_id}`}>{child.family}</Link> : child.family}</dd>
            <dt>Address</dt><dd>{child.address ?? 'not recorded'}</dd>
            {parents.flatMap((p, i) => [
              <dt key={`pt${i}`}>{p.relationship}</dt>,
              <dd key={`pd${i}`}>{p.name} · {p.phone}{p.email && <> · {p.email}</>}<div className="muted small">{[p.occupation, p.nationality].filter(Boolean).join(' · ')}</div></dd>,
            ])}
            {emergency.flatMap((e, i) => [
              <dt key={`et${i}`}>Emergency {i + 1}</dt>,
              <dd key={`ed${i}`}>{e.name} ({e.relationship}) · {e.phone} {e.authorised_pickup && <span className="pill good">may pick up</span>}</dd>,
            ])}
            <dt>Siblings</dt>
            <dd>{siblings.length === 0 ? 'none at this school' : siblings.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link href={`/children/${s.id}`}>{s.name}</Link>{s.class_name && ` (${s.class_name})`}</span>)}</dd>
          </dl>
        </div>
      </div>

      )}

      {tab === 'journey' && (<>
      <div className="panel">
        <h2>Journey, from entry to exit</h2>
        <ol className="journey">
          {events.map((e, i) => (
            <li key={i}><span className="when">{e.date.slice(0, 10)}</span><span><strong>{e.what}</strong>{e.detail && <span className="muted"> · {e.detail}</span>}</span></li>
          ))}
          {!child.exit_date && <li className="open"><span className="when">today</span><span className="muted">Still at the school</span></li>}
        </ol>
      </div>

      <div className="panel scroll">
        <h2>Class history</h2>
        <table>
          <thead><tr><th>Year</th><th>Class</th><th>Level</th><th>From</th><th>To</th><th>Status</th><th>Reason</th></tr></thead>
          <tbody>
            {history.map((h, i) => (
              <tr key={i}>
                <td>{h.year}</td><td>{h.class}</td><td>{h.level}</td><td>{h.start_date}</td><td>{h.end_date ?? ''}</td>
                <td><span className={`pill ${h.status === 'active' ? 'good' : 'warn'}`}>{STATUS[h.status] ?? h.status}</span></td>
                <td className="muted">{h.reason ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      </>)}

      {tab === 'programmes' && (
      <div className="panel scroll">
        <h2>Clubs and programmes</h2>
        {clubs.length === 0 ? <p className="muted">None.</p> : (
          <table>
            <thead><tr><th>Programme</th><th>Term</th><th>Slot</th><th>From</th><th>To</th><th>Status</th></tr></thead>
            <tbody>
              {clubs.map((c, i) => (
                <tr key={i}>
                  <td>{c.club}</td><td>{c.term}</td>
                  <td>{['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'][c.weekday]} {c.start_time}</td>
                  <td>{c.status === 'waitlisted' ? '' : c.start_date}</td><td>{c.status === 'waitlisted' ? '' : c.end_date ?? ''}</td>
                  <td><span className={`pill ${c.status === 'enrolled' ? 'good' : c.status === 'waitlisted' ? 'info' : 'warn'}`}>{c.status === 'swapped_out' ? 'swapped to another slot' : c.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      )}

      {tab === 'billing' && showMoney && (
        <div className="panel scroll">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>Invoices</h2>
            {['owner', 'director', 'finance'].includes(user.role) && <span className="small"><Link href={`/billing/child/${child.id}`}>This child&apos;s bill set-up</Link> · <Link href={`/families/${child.family_id}`}>Family account</Link></span>}
          </div>
          {invoices.length === 0 ? <p className="muted">None issued yet.</p> : (
            <table>
              <thead><tr><th>Invoice</th><th>For</th><th>Term</th><th className="num">Total</th><th className="num">Paid</th><th>Status</th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td><Link href={`/invoices/${i.id}`}>{i.number}</Link></td>
                    <td>{i.kind === 'term' ? 'Tuition and fees' : i.kind === 'club' ? 'Programmes' : 'Shop'}</td><td>{i.term}</td>
                    <td className="num">{fmt(i.total)}</td><td className="num">{fmt(i.paid)}</td>
                    <td>{i.status === 'paid' ? <span className="pill good">paid</span> : <span className="pill info">{i.status === 'part_paid' ? 'part paid' : 'issued'}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'journey' && (<>
      <div className="panel scroll">
        <h2>Letters from the school</h2>
        {letters.length === 0 ? <p className="muted">None issued.</p> : (
          <table>
            <thead><tr><th>Reference</th><th>Letter</th><th>Issued</th><th>For</th><th>By</th></tr></thead>
            <tbody>
              {letters.map((l) => (
                <tr key={l.id}>
                  <td>{canEdit ? <Link href={`/letters/${l.id}`}>{l.number}</Link> : l.number}</td><td>{l.title}</td><td>{l.issued_on}</td><td className="muted">{l.purpose}</td><td className="muted">{l.issued_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {canEdit && (
          <details style={{ marginTop: 14 }}>
            <summary><strong>Issue a letter</strong> <span className="muted small">· for a visa, another school, or a fee claim</span></summary>
            <form action={issueLetterAction} className="form" style={{ marginTop: 12 }}>
              <input type="hidden" name="childId" value={child.id} />
              <div className="fields">
                <label>Type<select name="kind">{Object.entries(LETTER_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label>Addressed to<input type="text" name="addressedTo" defaultValue="To whom it may concern" /></label>
                <label>What it is for<input type="text" name="purpose" placeholder="e.g. a visa application at the Embassy of Japan" required /></label>
                <label>Signed by<input type="text" name="signatoryName" defaultValue={director?.name ?? ''} required /></label>
                <label>Title<input type="text" name="signatoryTitle" defaultValue="School Director" /></label>
              </div>
              <div><button className="btn">Issue and open the letter</button></div>
            </form>
          </details>
        )}
      </div>

      {canEdit && !child.exit_date && child.class_id && (
        <div className="grid2">
          <div className="panel">
            <h2>Move to another class</h2>
            <form action={moveChildAction}>
              <input type="hidden" name="childId" value={child.id} />
              <div className="row" style={{ marginBottom: 10 }}>
                <select name="classId" className="pick" defaultValue="" required>
                  <option value="" disabled>Choose a class</option>
                  {levels.map(([levelId, levelName]) => (
                    <optgroup key={levelId} label={levelId === child.level_id ? `${levelName} (same level)` : `${levelName} (change of level)`}>
                      {classes.filter((c) => c.level_id === levelId && c.id !== child.class_id).map((c) => (
                        <option key={c.id} value={c.id} disabled={c.enrolled >= c.capacity}>
                          {c.name} · {c.enrolled >= c.capacity ? 'full' : `${c.capacity - c.enrolled} seats free`}{c.tuition !== currentTuition ? ` · tuition ${fmt(c.tuition)}` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <input type="date" name="moveDate" className="date" defaultValue={today} required />
              </div>
              <div className="row">
                <input type="text" name="reason" className="reason" placeholder="Reason, kept in the history" required />
                <button className="btn">Move</button>
              </div>
            </form>
            <p className="muted small" style={{ marginBottom: 0 }}>A move within the level changes nothing on the bill. A change of level changes the price from the next invoice.</p>
          </div>
          <div className="panel">
            <h2>Record that the child has left</h2>
            <form action={recordExitAction}>
              <input type="hidden" name="childId" value={child.id} />
              <div className="row" style={{ marginBottom: 10 }}>
                <input type="date" name="exitDate" className="date" defaultValue={today} required title="Last day" />
                <input type="text" name="destination" className="reason" placeholder="Next school, if known" />
              </div>
              <div className="row">
                <input type="text" name="reason" className="reason" placeholder="Reason for leaving" required />
                <button className="btn danger">Record exit</button>
              </div>
            </form>
            <p className="muted small" style={{ marginBottom: 0 }}>Closes the class place and any club places. The record and its history are kept. No refund is calculated.</p>
          </div>
        </div>
      )}
      </>)}

      {tab === 'health' && showHealth && (
        <>
          <div className="pair">
            <form action={saveHealthProfileAction} className="form">
              <input type="hidden" name="childId" value={child.id} />
              <fieldset>
                <legend>What staff must know</legend>
                <div className="fields">
                  <label>Allergies<input type="text" name="allergies" defaultValue={profile?.allergies ?? ''} disabled={!officeHealth} placeholder="none known" /></label>
                  <label>Medical conditions<input type="text" name="conditions" defaultValue={profile?.conditions ?? ''} disabled={!officeHealth} /></label>
                  <label>Regular medication<input type="text" name="medications" defaultValue={profile?.medications ?? ''} disabled={!officeHealth} /></label>
                  <label>Diet<input type="text" name="dietary" defaultValue={profile?.dietary ?? ''} disabled={!officeHealth} placeholder="e.g. no pork, vegetarian" /></label>
                </div>
                {child.medical_notes && <p className="hint" style={{ margin: '10px 0 0' }}>Given at registration: {child.medical_notes}</p>}
              </fieldset>
              <fieldset>
                <legend>Care and cover</legend>
                <div className="fields">
                  <label>Family doctor<input type="text" name="doctor" defaultValue={profile?.doctor ?? ''} disabled={!officeHealth} /></label>
                  <label>Preferred hospital<input type="text" name="hospital" defaultValue={profile?.hospital ?? ''} disabled={!officeHealth} /></label>
                  <label>Insurance<input type="text" name="insurance" defaultValue={profile?.insurance ?? ''} disabled={!officeHealth} placeholder="insurer and policy number" /></label>
                  <label>Vaccinations<input type="text" name="vaccinations" defaultValue={profile?.vaccinations ?? ''} disabled={!officeHealth} placeholder="e.g. up to date, book seen May 2027" /></label>
                </div>
                <label style={{ marginTop: 12 }}>Other notes<textarea name="notes" defaultValue={profile?.notes ?? ''} disabled={!officeHealth} /></label>
              </fieldset>
              {officeHealth
                ? <div><button className="btn">Save health record</button>{profile?.updated_by && <span className="muted small"> Last saved by {profile.updated_by} on {profile.updated_on}.</span>}</div>
                : <p className="muted small" style={{ margin: 0 }}>The school office keeps this part. You can add to the log beside it.</p>}
            </form>

            <div className="panel">
              <h2>Add to the health log</h2>
              <form action={addHealthLogAction} className="form">
                <input type="hidden" name="childId" value={child.id} />
                <div className="fields">
                  <label>What<select name="kind">{Object.entries(LOG_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  <label>Date<input type="date" name="date" defaultValue={today} /></label>
                  <label>Height (cm)<input type="text" name="height" inputMode="decimal" /></label>
                  <label>Weight (kg)<input type="text" name="weight" inputMode="decimal" /></label>
                  <label>Temperature (°C)<input type="text" name="temperature" inputMode="decimal" /></label>
                </div>
                <label>What happened or was found<input type="text" name="detail" placeholder="e.g. fever after lunch, sent home" /></label>
                <label>What was done<input type="text" name="action" placeholder="e.g. mother collected at 13:10" /></label>
                <div><button className="btn ghost">Add</button> <span className="muted small">For an accident or a concern, <Link href="/wellbeing?tab=report">report an incident</Link> instead.</span></div>
              </form>
            </div>
          </div>

          <div className="panel scroll" style={{ marginTop: 20 }}>
            <h2>Health log</h2>
            {healthLog.length === 0 ? <p className="muted">Nothing recorded yet.</p> : (
              <table>
                <thead><tr><th>Date</th><th>What</th><th>Detail</th><th className="num">Height</th><th className="num">Weight</th><th className="num">Temp</th><th>By</th></tr></thead>
                <tbody>
                  {healthLog.map((h) => (
                    <tr key={h.id}>
                      <td>{h.log_date}</td><td>{LOG_KIND[h.kind]}</td><td>{h.detail}{h.action && <div className="muted small">{h.action}</div>}</td>
                      <td className="num">{h.height_cm ? `${h.height_cm} cm` : ''}</td><td className="num">{h.weight_kg ? `${h.weight_kg} kg` : ''}</td><td className="num">{h.temperature ? `${h.temperature}°` : ''}</td>
                      <td className="muted">{h.recorded_by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="panel scroll">
            <h2>Incidents</h2>
            {incidents.length === 0 ? <p className="muted">None recorded.</p> : (
              <table>
                <thead><tr><th>Report</th><th>Date</th><th>What</th><th>How serious</th><th>Parent told</th><th>Status</th></tr></thead>
                <tbody>
                  {incidents.map((i) => (
                    <tr key={i.id}>
                      <td><Link href={`/wellbeing/incidents/${i.id}`}>{i.number}</Link></td><td>{i.occurred_on}</td><td>{INCIDENT_CATEGORY[i.category]}</td>
                      <td><span className={`pill sev-${i.severity}`}>{SEVERITY[i.severity]}</span></td>
                      <td>{i.parent_informed ? 'yes' : <span className="pill bad">not yet</span>}</td><td>{i.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </>
  );
}
