import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createSlotAction } from '../../../actions';
import { bookProgrammeAction, saveConditionsAction, updateSlotAction } from '../../../programme-actions';
import { guard } from '@/lib/auth';
import { WEEKDAYS } from '@/lib/club-rules';
import { FEE_BASIS, KINDS } from '@/lib/clubs';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { fmt } from '@/lib/money';
import { programmeClashes } from '@/lib/programmes';

export const dynamic = 'force-dynamic';

type Club = {
  id: number; name: string; kind: string; description: string | null; level_ids: number[]; open_to_external: boolean; fee_basis: string;
  day_rate: number | null; programme_fee: number | null; start_date: string | null; end_date: string | null; active: boolean;
};
type SlotRow = { id: number; weekday: number; start_time: string; end_time: string; room: string; instructor_id: number; instructor: string; capacity: number; fee_per_term: number; enrolled: number; waitlisted: number; sessions: number; held: number };
type Booking = { child_id: number; name: string; code: string; class_name: string | null; external: boolean; days: string; from_date: string; to_date: string | null; invoiced: boolean };

export default async function ProgrammePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ term?: string; msg?: string; err?: string }> }) {
  await guard('clubs');
  const { id } = await params;
  const sp = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const club = await one<Club>('select * from club where id = $1 and entity_id = $2', [Number(id), entity.id]);
  if (!club) notFound();
  const terms = await q<{ id: number; name: string; start_date: string; end_date: string }>('select id, name, start_date, end_date from term where year_id = $1 order by seq', [year.id]);
  const term = terms.find((t) => t.id === Number(sp.term)) ?? terms[0];
  const levels = await q<{ id: number; name: string }>('select id, name from level order by sort');
  const instructors = await q<{ id: number; name: string; kind: string }>('select id, name, kind from instructor where entity_id = $1 and active order by name', [entity.id]);
  const slots = await q<SlotRow>(
    `select s.id, s.weekday, s.start_time, s.end_time, s.room, s.instructor_id, i.name as instructor, s.capacity, s.fee_per_term,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled') as enrolled,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'waitlisted') as waitlisted,
            (select count(*) from club_session x where x.slot_id = s.id and x.status <> 'cancelled') as sessions,
            (select count(*) from club_session x where x.slot_id = s.id and x.status = 'held') as held
       from club_slot s join instructor i on i.id = s.instructor_id where s.club_id = $1 and s.term_id = $2 order by s.weekday, s.start_time`, [club.id, term.id]);
  const clashes = (await programmeClashes(await getDb(), entity.id, term.id)).filter((c) => slots.some((s) => s.id === c.slotId));
  const bookings = await q<Booking>(
    `select c.id as child_id, c.name, c.code, c.external, cy.class_name,
            string_agg(substr('MonTueWedThuFri', (s.weekday - 1) * 3 + 1, 3), ' ' order by s.weekday) as days,
            min(e.start_date) as from_date, max(e.end_date) as to_date, bool_and(e.invoice_id is not null) as invoiced
       from club_enrolment e join club_slot s on s.id = e.slot_id join child c on c.id = e.child_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = $3 and cy.status = 'active'
      where s.club_id = $1 and s.term_id = $2 and e.status = 'enrolled'
      group by c.id, c.name, c.code, c.external, cy.class_name order by c.name`, [club.id, term.id, year.id]);
  const eligible = await q<{ id: number; label: string }>(
    `select c.id, coalesce(cy.class_name, 'not a student') || ' · ' || c.name || ' (' || c.code || ')' as label
       from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.entity_id = $1 and c.exit_date is null
        and ((c.external and $3::boolean) or (not c.external and cy.level_id = any($4::int[])))
      order by c.external, cy.class_name, c.name`, [entity.id, year.id, club.open_to_external, club.level_ids ?? []]);

  const byDay = club.fee_basis === 'day';
  const fee = byDay ? club.day_rate ?? 0 : club.fee_basis === 'programme' ? club.programme_fee ?? 0 : slots[0]?.fee_per_term ?? 0;
  const here = `/clubs/programmes/${club.id}?term=${term.id}`;

  return (
    <>
      <p className="small"><Link href={`/clubs?tab=setup&term=${term.id}`}>← Programmes</Link></p>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{club.name} <span className="pill info">{KINDS[club.kind]}</span> {!club.active && <span className="pill bad">closed</span>}</h1>
        <div className="row">{terms.map((t) => <Link key={t.id} href={`/clubs/programmes/${club.id}?term=${t.id}`} className={`btn small ${t.id === term.id ? '' : 'ghost'}`}>{t.name}</Link>)}</div>
      </div>
      <p className="sub">
        {club.start_date ? `Runs ${club.start_date} to ${club.end_date}, billed with ${term.name}` : `Runs every week of ${term.name}`} · THB {fmt(fee)} {FEE_BASIS[club.fee_basis]}
      </p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}

      <div className="cards">
        <div className="card"><div className="k">Days a week</div><div className="v">{slots.length}</div><div className="n">{slots.map((s) => WEEKDAYS[s.weekday].slice(0, 3)).join(' ') || 'none this term'}</div></div>
        <div className="card"><div className="k">Children</div><div className="v">{bookings.length}</div><div className="n">{bookings.filter((b) => b.external).length} not students</div></div>
        <div className="card"><div className="k">Places</div><div className="v">{slots.reduce((s, x) => s + x.enrolled, 0)} / {slots.reduce((s, x) => s + x.capacity, 0)}</div><div className="n">across the week</div></div>
        <div className="card"><div className="k">Not yet invoiced</div><div className="v">{bookings.filter((b) => !b.invoiced).length}</div><div className="n">children</div></div>
      </div>

      {clashes.length > 0 && (
        <div className="panel">
          <h2>Clashes to sort out</h2>
          {clashes.map((c) => <div key={c.slotId}><span className="pill warn">clash</span> {c.text}</div>)}
        </div>
      )}

      <div className="panel scroll">
        <h2>Slots in {term.name}</h2>
        {slots.length === 0 ? <p className="muted">No slots in this term. Add a day below.</p> : (
          <table>
            <thead><tr><th>Day</th><th>Time</th><th>Room</th><th>Run by</th><th className="num">Children</th><th className="num">Waitlist</th><th className="num">Sessions held</th><th>Change</th></tr></thead>
            <tbody>
              {slots.map((s) => (
                <tr key={s.id}>
                  <td><Link href={`/clubs/slots/${s.id}`}>{WEEKDAYS[s.weekday]}</Link></td><td>{s.start_time}–{s.end_time}</td><td>{s.room}</td><td>{s.instructor}</td>
                  <td className="num">{s.enrolled} / {s.capacity}</td><td className="num">{s.waitlisted || ''}</td><td className="num">{s.held} / {s.sessions}</td>
                  <td>
                    <details>
                      <summary className="small">Change day, time, room or size</summary>
                      <form action={updateSlotAction} style={{ marginTop: 8 }}>
                        <input type="hidden" name="slotId" value={s.id} /><input type="hidden" name="clubId" value={club.id} /><input type="hidden" name="termId" value={term.id} />
                        <div className="row" style={{ marginBottom: 6 }}>
                          <select name="weekday" className="pick" defaultValue={s.weekday} aria-label="Day">{[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}</select>
                          <input type="text" name="startTime" className="date" style={{ width: 70 }} defaultValue={s.start_time} aria-label="Starts" />
                          <input type="text" name="endTime" className="date" style={{ width: 70 }} defaultValue={s.end_time} aria-label="Ends" />
                          <input type="text" name="room" className="date" style={{ width: 120 }} defaultValue={s.room} aria-label="Room" />
                        </div>
                        <div className="row">
                          <select name="instructorId" className="pick" defaultValue={s.instructor_id} aria-label="Run by">{instructors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
                          <input type="text" name="capacity" className="date" style={{ width: 60 }} defaultValue={s.capacity} aria-label="Children per slot" />
                          {club.fee_basis === 'slot_term' ? <input type="text" name="fee" className="date" style={{ width: 90 }} defaultValue={(s.fee_per_term / 100).toFixed(0)} aria-label="Fee per term" /> : <input type="hidden" name="fee" value="0" />}
                          <button className="btn small">Save</button>
                        </div>
                        <p className="muted small" style={{ margin: '6px 0 0' }}>A new day moves the sessions from {today} onwards. Sessions already held stay where they were.</p>
                      </form>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <details style={{ marginTop: 12 }}>
          <summary><strong>Add another day</strong> <span className="muted small">· refused if the room or the person is already taken</span></summary>
          <form action={createSlotAction} className="form wide" style={{ marginTop: 12 }}>
            <input type="hidden" name="termId" value={term.id} /><input type="hidden" name="clubId" value={club.id} /><input type="hidden" name="returnTo" value={here} />
            <input type="hidden" name="slotStart" value={club.start_date ?? ''} /><input type="hidden" name="slotEnd" value={club.end_date ?? ''} />
            <div className="fields">
              <label>Day<select name="weekday">{[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}</select></label>
              <label>Starts<input type="text" name="startTime" defaultValue={slots[0]?.start_time ?? '15:30'} /></label>
              <label>Ends<input type="text" name="endTime" defaultValue={slots[0]?.end_time ?? '16:30'} /></label>
              <label>Room<input type="text" name="room" defaultValue={slots[0]?.room ?? ''} required /></label>
              <label>Run by<select name="instructorId" defaultValue={slots[0]?.instructor_id}>{instructors.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.kind})</option>)}</select></label>
              <label>Children per slot<input type="text" name="capacity" defaultValue={slots[0]?.capacity ?? 10} /></label>
              {club.fee_basis === 'slot_term' ? <label>Fee per term (THB)<input type="text" name="fee" defaultValue={((slots[0]?.fee_per_term ?? 450000) / 100).toFixed(0)} /></label> : <input type="hidden" name="fee" value="0" />}
            </div>
            <div><button className="btn ghost">Add the day and create its sessions</button></div>
          </form>
        </details>
      </div>

      <div className="pair">
        <div className="panel">
          <h2>Book a child</h2>
          {slots.length === 0 ? <p className="muted">Add a slot first.</p> : (
            <form action={bookProgrammeAction} className="form">
              <input type="hidden" name="clubId" value={club.id} /><input type="hidden" name="termId" value={term.id} />
              <label>Child
                <select name="childId" required defaultValue="">
                  <option value="" disabled>Choose an eligible child</option>
                  {eligible.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label>
              <div>
                <div className="hint" style={{ marginBottom: 4 }}>Days of the week</div>
                <div className="checks">{slots.map((s) => <label key={s.id}><input type="checkbox" name="weekday" value={s.weekday} defaultChecked /> {WEEKDAYS[s.weekday]} {s.enrolled >= s.capacity && !byDay && <span className="pill warn">full</span>}</label>)}</div>
              </div>
              {byDay && (
                <div className="fields">
                  <label>First day<input type="date" name="from" defaultValue={club.start_date ?? term.start_date} required /></label>
                  <label>Last day<input type="date" name="to" defaultValue={club.end_date ?? term.end_date} required /></label>
                </div>
              )}
              <div><button className="btn">Book</button></div>
              <p className="hint" style={{ margin: 0 }}>
                {byDay ? 'Charged for each day the programme runs between those dates, on the days ticked.'
                  : club.fee_basis === 'programme' ? 'One fee covers every day ticked.' : 'Each day ticked is charged per term. A full day puts the child on its waitlist.'}
              </p>
            </form>
          )}
        </div>

        <form action={saveConditionsAction} className="form">
          <input type="hidden" name="clubId" value={club.id} /><input type="hidden" name="termId" value={term.id} />
          <fieldset>
            <legend>Conditions</legend>
            <div className="fields">
              <label>Name<input type="text" name="name" defaultValue={club.name} required /></label>
              <label>Description<input type="text" name="description" defaultValue={club.description ?? ''} /></label>
            </div>
            <div className="hint" style={{ margin: '12px 0 4px' }}>Levels allowed in</div>
            <div className="checks">{levels.map((l) => <label key={l.id}><input type="checkbox" name="level" value={l.id} defaultChecked={(club.level_ids ?? []).includes(l.id)} /> {l.name}</label>)}</div>
            <label className="check"><input type="checkbox" name="openToExternal" defaultChecked={club.open_to_external} /><span>Open to children who are not students</span></label>
            <div className="fields" style={{ marginTop: 12 }}>
              {club.fee_basis !== 'slot_term' && <label>{byDay ? 'Rate per day (THB)' : 'Programme fee (THB)'}<input type="text" name="fee" defaultValue={(fee / 100).toFixed(0)} /></label>}
              {!byDay && <label>Drop-in day rate (THB)<input type="text" name="dropInRate" defaultValue={club.day_rate ? (club.day_rate / 100).toFixed(0) : ''} placeholder="no drop-ins" /></label>}
            </div>
            <label className="check"><input type="checkbox" name="active" defaultChecked={club.active} /><span>Open for bookings and shown on the timetable</span></label>
          </fieldset>
          <div><button className="btn ghost">Save conditions</button></div>
        </form>
      </div>

      <div className="panel scroll" style={{ marginTop: 20 }}>
        <h2>Children booked</h2>
        {bookings.length === 0 ? <p className="muted">Nobody yet.</p> : (
          <table>
            <thead><tr><th>Child</th><th>Class</th><th>Days</th><th>From</th><th>To</th><th>Invoice</th></tr></thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.child_id}>
                  <td><Link href={`/children/${b.child_id}`}>{b.name}</Link> <span className="muted small">{b.code}</span></td>
                  <td>{b.external ? <span className="pill warn">not a student</span> : b.class_name}</td>
                  <td>{b.days}</td><td>{b.from_date}</td><td>{b.to_date ?? ''}</td>
                  <td>{b.invoiced ? <span className="pill good">invoiced</span> : <span className="muted">not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>To swap a day, withdraw a child or see a waitlist, open the day in the slots table above.</p>
      </div>
    </>
  );
}
