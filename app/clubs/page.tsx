import Link from 'next/link';
import { guard } from '@/lib/auth';
import { issueClubInvoicesAction, simulateAttendanceAction } from '../actions';
import { addExternalChildAction, createProgrammeAction } from '../programme-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { WEEKDAYS } from '@/lib/club-rules';
import { FEE_BASIS, KINDS } from '@/lib/clubs';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { programmeClashes } from '@/lib/programmes';
import { rulesFor } from '@/lib/settings';

export const dynamic = 'force-dynamic';

const TABS = ['timetable', 'setup', 'children'] as const;
const TONE: Record<string, string> = { club: 'info', after_school: 'good', holiday_care: 'warn', camp: 'warn' };

type SlotRow = {
  id: number; club_id: number; club: string; kind: string; weekday: number; start_time: string; end_time: string; room: string; instructor: string; instructor_kind: string;
  capacity: number; fee_per_term: number; fee_basis: string; day_rate: number | null; programme_fee: number | null; own_from: string | null; own_to: string | null;
  enrolled: number; waitlisted: number; unbilled: number; held: number; sessions: number;
};
type Programme = {
  id: number; name: string; kind: string; description: string | null; fee_basis: string; day_rate: number | null; programme_fee: number | null; open_to_external: boolean;
  start_date: string | null; end_date: string | null; active: boolean; levels: string | null; slots: number; children: number; fee_per_term: number | null;
};
type External = { id: number; code: string; name: string; nickname: string | null; dob: string; guardian: string | null; phone: string | null; bookings: number; family_id: number };

export default async function Clubs({ searchParams }: { searchParams: Promise<{ term?: string; tab?: string; kind?: string; msg?: string; err?: string }> }) {
  await guard('clubs');
  const sp = await searchParams;
  const tab = pickTab(sp.tab, TABS);
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const terms = await q<{ id: number; name: string; start_date: string; end_date: string }>('select id, name, start_date, end_date from term where year_id = $1 order by seq', [year.id]);
  const term = terms.find((t) => t.id === Number(sp.term)) ?? terms[0];
  const kind = sp.kind && sp.kind in KINDS ? sp.kind : '';

  const slots = await q<SlotRow>(
    `select s.id, c.id as club_id, c.name as club, c.kind, s.weekday, s.start_time, s.end_time, s.room, i.name as instructor, i.kind as instructor_kind, s.capacity, s.fee_per_term,
            c.fee_basis, c.day_rate, c.programme_fee, s.start_date as own_from, s.end_date as own_to,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled') as enrolled,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'waitlisted') as waitlisted,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled' and e.invoice_id is null) as unbilled,
            (select count(*) from club_session x where x.slot_id = s.id and x.status = 'held') as held,
            (select count(*) from club_session x where x.slot_id = s.id and x.status <> 'cancelled') as sessions
       from club_slot s join club c on c.id = s.club_id join instructor i on i.id = s.instructor_id
      where s.entity_id = $1 and s.term_id = $2 and c.active order by s.weekday, s.start_time, c.name`, [entity.id, term.id]);
  const shown = kind ? slots.filter((s) => s.kind === kind) : slots;
  const toBill = await q<{ n: number }>(
    `select count(distinct child_id) as n from (
       select e.child_id from club_enrolment e join club_slot s on s.id = e.slot_id where e.entity_id = $1 and s.term_id = $2 and e.status = 'enrolled' and e.invoice_id is null
       union all
       select d.child_id from club_dropin d join club_session x on x.id = d.session_id join club_slot s on s.id = x.slot_id where d.entity_id = $1 and s.term_id = $2 and d.invoice_id is null) u`, [entity.id, term.id]);
  const clashes = await programmeClashes(await getDb(), entity.id, term.id);

  const programmes = tab === 'setup' ? await q<Programme>(
    `select c.id, c.name, c.kind, c.description, c.fee_basis, c.day_rate, c.programme_fee, c.open_to_external, c.start_date, c.end_date, c.active,
            (select string_agg(l.name, ', ' order by l.sort) from level l where l.id = any(c.level_ids)) as levels,
            (select count(*) from club_slot s where s.club_id = c.id and s.term_id = $2) as slots,
            (select min(s.fee_per_term) from club_slot s where s.club_id = c.id and s.term_id = $2) as fee_per_term,
            (select count(distinct e.child_id) from club_enrolment e join club_slot s on s.id = e.slot_id where s.club_id = c.id and s.term_id = $2 and e.status = 'enrolled') as children
       from club c where c.entity_id = $1 order by c.active desc, case c.kind when 'club' then 1 when 'after_school' then 2 when 'holiday_care' then 3 else 4 end, c.name`, [entity.id, term.id]) : [];
  const levels = tab === 'setup' ? await q<{ id: number; name: string }>('select id, name from level order by sort') : [];
  const instructors = tab === 'setup' ? await q<{ id: number; name: string; kind: string }>('select id, name, kind from instructor where entity_id = $1 and active order by name', [entity.id]) : [];
  const rules = await rulesFor(await getDb(), entity.id);
  const externals = tab === 'children' ? await q<External>(
    `select c.id, c.code, c.name, c.nickname, c.dob, c.family_id,
            (select g.name from guardian g where g.family_id = c.family_id order by g.id limit 1) as guardian,
            (select g.phone from guardian g where g.family_id = c.family_id order by g.id limit 1) as phone,
            (select count(*) from club_enrolment e where e.child_id = c.id and e.status = 'enrolled') as bookings
       from child c where c.entity_id = $1 and c.external order by c.name`, [entity.id]) : [];

  const sum = (k: 'enrolled' | 'capacity' | 'waitlisted' | 'unbilled' | 'held') => shown.reduce((s, r) => s + r[k], 0);
  const price = (s: { fee_basis: string; fee_per_term: number | null; day_rate: number | null; programme_fee: number | null }) =>
    s.fee_basis === 'day' ? `${fmt(s.day_rate ?? 0)} a day` : s.fee_basis === 'programme' ? `${fmt(s.programme_fee ?? 0)} in all` : `${fmt(s.fee_per_term ?? 0)} a term`;
  const here = `/clubs?term=${term.id}`;

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>Clubs and programmes <span className="pill info">{year.name} {term.name}</span></h1>
        <div className="row">
          {terms.map((t) => <Link key={t.id} href={`/clubs?term=${t.id}&tab=${tab}`} className={`btn small ${t.id === term.id ? '' : 'ghost'}`}>{t.name}</Link>)}
          <Link href="/clubs/pay" className="btn small ghost">Instructor pay</Link>
        </div>
      </div>
      <p className="sub">School {entity.code} · clubs, after-school care, holiday daycare and camps · term runs {term.start_date} to {term.end_date} · today is {today}</p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}
      <Tabs base={here} current={tab} tabs={[
        { key: 'timetable', label: 'Timetable and billing', count: clashes.length || null }, { key: 'setup', label: 'Programmes and set-up' }, { key: 'children', label: 'Children who are not students' },
      ]} />

      {tab === 'timetable' && (
        <>
          <div className="row" style={{ marginBottom: 14 }}>
            <Link href={`${here}&tab=timetable`} className={`btn small ${kind ? 'ghost' : ''}`}>Everything</Link>
            {Object.entries(KINDS).filter(([k]) => slots.some((s) => s.kind === k)).map(([k, v]) => (
              <Link key={k} href={`${here}&tab=timetable&kind=${k}`} className={`btn small ${kind === k ? '' : 'ghost'}`}>{v}</Link>
            ))}
          </div>
          <div className="cards">
            <div className="card"><div className="k">Time slots</div><div className="v">{shown.length}</div><div className="n">across {new Set(shown.map((s) => s.club)).size} programmes</div></div>
            <div className="card"><div className="k">Places taken</div><div className="v">{sum('enrolled')} / {sum('capacity')}</div><div className="n">children per slot limit</div></div>
            <div className="card"><div className="k">Waitlist</div><div className="v">{sum('waitlisted')}</div><div className="n">children waiting</div></div>
            <div className="card"><div className="k">Not yet invoiced</div><div className="v">{sum('unbilled')}</div><div className="n">places, {toBill[0].n} children in all</div></div>
            <div className="card"><div className="k">Sessions held</div><div className="v">{sum('held')}</div><div className="n">attendance recorded</div></div>
          </div>

          <div className="panel">
            <div className="row">
              <form action={issueClubInvoicesAction}>
                <input type="hidden" name="termId" value={term.id} />
                <button className="btn" disabled={toBill[0].n === 0}>{toBill[0].n ? `Issue programme invoices for ${toBill[0].n} children` : 'Every place is invoiced'}</button>
              </form>
              <form action={simulateAttendanceAction}>
                <input type="hidden" name="termId" value={term.id} />
                <button className="btn ghost">Simulate attendance up to today</button>
              </form>
              <span className="muted small">One invoice per child covers every programme, with a QR code like tuition. Waitlisted children are not charged.</span>
            </div>
          </div>

          {clashes.length > 0 && (
            <div className="panel">
              <h2>Clashes to sort out ({clashes.length})</h2>
              {clashes.map((c) => <div key={c.slotId}><span className="pill warn">clash</span> {c.text} <Link href={`/clubs/slots/${c.slotId}`}>open</Link></div>)}
              <p className="muted small" style={{ marginBottom: 0 }}>Change the day, time, room or person on the programme&apos;s page.</p>
            </div>
          )}

          <div className="panel scroll">
            <h2>Timetable</h2>
            {shown.length === 0 ? <p className="muted">Nothing runs in this term yet. Set a programme up under &quot;Programmes and set-up&quot;.</p> : (
              <table>
                <thead>
                  <tr><th>Day</th><th>Time</th><th>Programme</th><th>Room</th><th>Run by</th><th className="num">Children</th><th>Fill</th><th className="num">Waitlist</th><th className="num">Fee (THB)</th><th className="num">Held</th></tr>
                </thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id}>
                      <td>{WEEKDAYS[s.weekday]}</td>
                      <td>{s.start_time}–{s.end_time}</td>
                      <td>
                        <Link href={`/clubs/slots/${s.id}`}>{s.club}</Link> {s.kind !== 'club' && <span className={`pill ${TONE[s.kind]}`}>{KINDS[s.kind]}</span>}
                        {s.own_from && <div className="muted small">{s.own_from} to {s.own_to}</div>}
                      </td>
                      <td>{s.room}</td>
                      <td>{s.instructor} {s.instructor_kind === 'external' && <span className="pill warn">external</span>}</td>
                      <td className="num">{s.enrolled} / {s.capacity}</td>
                      <td><div className="bar"><span style={{ width: `${Math.min(100, (s.enrolled / s.capacity) * 100)}%` }} /></div></td>
                      <td className="num">{s.waitlisted || ''}</td>
                      <td className="num">{price(s)}</td>
                      <td className="num">{s.held} / {s.sessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'setup' && (
        <>
          <div className="panel scroll">
            <h2>Programmes</h2>
            <table>
              <thead><tr><th>Programme</th><th>Kind</th><th>Who may join</th><th>Fee</th><th className="num">Slots this term</th><th className="num">Children</th><th /></tr></thead>
              <tbody>
                {programmes.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`/clubs/programmes/${p.id}?term=${term.id}`}><strong>{p.name}</strong></Link>{p.start_date && <div className="muted small">{p.start_date} to {p.end_date}</div>}</td>
                    <td><span className={`pill ${TONE[p.kind]}`}>{KINDS[p.kind]}</span> {!p.active && <span className="pill bad">closed</span>}</td>
                    <td>{p.levels ?? 'no levels'}{p.open_to_external && <> <span className="pill warn">and non-students</span></>}</td>
                    <td>THB {price(p)}<div className="muted small">{FEE_BASIS[p.fee_basis]}</div></td>
                    <td className="num">{p.slots || ''}</td><td className="num">{p.children || ''}</td>
                    <td><Link href={`/clubs/programmes/${p.id}?term=${term.id}`}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form action={createProgrammeAction} className="form wide">
            <input type="hidden" name="termId" value={term.id} />
            <h2 style={{ margin: 0 }}>Set up a programme</h2>
            <p className="muted small" style={{ margin: 0 }}>Fill in the conditions once. The system creates a slot for each day ticked and every dated session in it. A day, time or room can be changed afterwards.</p>
            <fieldset>
              <legend>1. What it is</legend>
              <div className="fields">
                <label>Name<input type="text" name="name" required placeholder="e.g. Robotics, After-school care, October camp" /></label>
                <label>Kind
                  <select name="kind" defaultValue="club">{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                </label>
                <label>Short description<input type="text" name="description" /></label>
              </div>
            </fieldset>
            <fieldset>
              <legend>2. Who may join</legend>
              <div className="checks">
                {levels.map((l) => <label key={l.id}><input type="checkbox" name="level" value={l.id} defaultChecked /> {l.name}</label>)}
              </div>
              <label className="check"><input type="checkbox" name="openToExternal" /><span>Also open to children who are not students of the school (holiday daycare, camps)</span></label>
            </fieldset>
            <fieldset>
              <legend>3. When it runs</legend>
              <div className="checks" style={{ marginBottom: 12 }}>
                {[1, 2, 3, 4, 5].map((d) => <label key={d}><input type="checkbox" name="weekday" value={d} /> {WEEKDAYS[d]}</label>)}
              </div>
              <div className="fields">
                <label>Starts<input type="text" name="startTime" defaultValue="15:30" /></label>
                <label>Ends<input type="text" name="endTime" defaultValue="16:30" /></label>
                <label>First day (holiday programmes)<input type="date" name="startDate" /></label>
                <label>Last day (holiday programmes)<input type="date" name="endDate" /></label>
              </div>
              <p className="hint" style={{ margin: '8px 0 0' }}>A club or after-school care runs every week of {term.name}. Holiday daycare and camps run on their own dates and are billed with {term.name}.</p>
            </fieldset>
            <fieldset>
              <legend>4. Where, who runs it, and how many</legend>
              <div className="fields">
                <label>Room<input type="text" name="room" required /></label>
                <label>Run by
                  <select name="instructorId">{instructors.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.kind})</option>)}</select>
                </label>
                <label>Children per slot<input type="text" name="capacity" defaultValue={rules.defaultCapacity} /></label>
              </div>
            </fieldset>
            <fieldset>
              <legend>5. What it costs</legend>
              <div className="fields">
                <label>Charged
                  <select name="feeBasis" defaultValue="slot_term">
                    <option value="slot_term">Per weekly slot, per term (clubs, after-school care)</option>
                    <option value="day">Per day booked (holiday daycare)</option>
                    <option value="programme">One fee for the whole programme (camps)</option>
                  </select>
                </label>
                <label>Fee (THB)<input type="text" name="fee" defaultValue="4500" /></label>
                <label>Drop-in day rate (THB, optional)<input type="text" name="dropInRate" placeholder="0" /></label>
              </div>
            </fieldset>
            <div><button className="btn">Set up and create the slots</button></div>
          </form>
        </>
      )}

      {tab === 'children' && (
        <>
          <div className="panel scroll">
            <h2>Children registered for programmes only</h2>
            <p className="muted small" style={{ marginTop: 0 }}>They are not students: no class, no term invoice and no register. They are billed for the programmes they attend.</p>
            {externals.length === 0 ? <p className="muted">None yet.</p> : (
              <table>
                <thead><tr><th>Code</th><th>Child</th><th>Born</th><th>Parent or guardian</th><th className="num">Current bookings</th><th /></tr></thead>
                <tbody>
                  {externals.map((c) => (
                    <tr key={c.id}>
                      <td>{c.code}</td><td><Link href={`/children/${c.id}`}>{c.name}</Link>{c.nickname && <span className="muted"> “{c.nickname}”</span>}</td><td>{c.dob}</td>
                      <td>{c.guardian} · {c.phone}</td><td className="num">{c.bookings || ''}</td>
                      <td><Link href={`/families/${c.family_id}`}>Account</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <form action={addExternalChildAction} className="form wide">
            <input type="hidden" name="termId" value={term.id} />
            <h2 style={{ margin: 0 }}>Register a child who is not a student</h2>
            <fieldset>
              <legend>The child</legend>
              <div className="fields">
                <label>Full name<input type="text" name="name" required /></label>
                <label>Nickname<input type="text" name="nickname" /></label>
                <label>Date of birth<input type="date" name="dob" required /></label>
              </div>
              <label style={{ marginTop: 12 }}>Allergies or medical notes<input type="text" name="medicalNotes" /></label>
            </fieldset>
            <fieldset>
              <legend>Parent or guardian, who is billed</legend>
              <div className="fields">
                <label>Name<input type="text" name="guardianName" required /></label>
                <label>Relationship<input type="text" name="relationship" defaultValue="Mother" /></label>
                <label>Phone<input type="tel" name="guardianPhone" required /></label>
              </div>
            </fieldset>
            <div><button className="btn">Register</button></div>
          </form>
        </>
      )}
    </>
  );
}
