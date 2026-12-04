import Link from 'next/link';
import { guard } from '@/lib/auth';
import { createSlotAction, issueClubInvoicesAction, simulateAttendanceAction } from '../actions';
import { WEEKDAYS } from '@/lib/club-rules';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type SlotRow = {
  id: number; club: string; weekday: number; start_time: string; end_time: string; room: string; instructor: string; instructor_kind: string;
  capacity: number; fee_per_term: number; enrolled: number; waitlisted: number; unbilled: number; held: number; sessions: number; levels: string;
};

export default async function Clubs({ searchParams }: { searchParams: Promise<{ term?: string; msg?: string; err?: string }> }) {
  const user = await guard('clubs');
  const { term: termParam, msg, err } = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const terms = await q<{ id: number; name: string; start_date: string; end_date: string }>('select id, name, start_date, end_date from term where year_id = $1 order by seq', [year.id]);
  const term = terms.find((t) => t.id === Number(termParam)) ?? terms[0];

  const slots = await q<SlotRow>(
    `select s.id, c.name as club, s.weekday, s.start_time, s.end_time, s.room, i.name as instructor, i.kind as instructor_kind, s.capacity, s.fee_per_term,
            (select min(name) from level where sort = c.min_level) || ' to ' || (select min(name) from level where sort = c.max_level) as levels,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled') as enrolled,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'waitlisted') as waitlisted,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled' and e.invoice_id is null) as unbilled,
            (select count(*) from club_session x where x.slot_id = s.id and x.status = 'held') as held,
            (select count(*) from club_session x where x.slot_id = s.id and x.status <> 'cancelled') as sessions
       from club_slot s join club c on c.id = s.club_id join instructor i on i.id = s.instructor_id
      where s.entity_id = $1 and s.term_id = $2 order by s.weekday, s.start_time, c.name`, [entity.id, term.id]);
  const clubs = await q<{ id: number; name: string }>('select id, name from club where entity_id = $1 order by name', [entity.id]);
  const instructors = await q<{ id: number; name: string; kind: string }>('select id, name, kind from instructor where entity_id = $1 and active order by name', [entity.id]);
  const toBill = await q<{ n: number }>(
    `select count(distinct e.child_id) as n from club_enrolment e join club_slot s on s.id = e.slot_id
      where e.entity_id = $1 and s.term_id = $2 and e.status = 'enrolled' and e.invoice_id is null`, [entity.id, term.id]);

  const sum = (k: 'enrolled' | 'capacity' | 'waitlisted' | 'unbilled' | 'held') => slots.reduce((s, r) => s + r[k], 0);

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>After-school clubs <span className="pill info">{year.name} {term.name}</span></h1>
        <div className="row">
          {terms.map((t) => <Link key={t.id} href={`/clubs?term=${t.id}`} className={`btn small ${t.id === term.id ? '' : 'ghost'}`}>{t.name}</Link>)}
          <Link href="/clubs/pay" className="btn small ghost">Instructor pay</Link>
        </div>
      </div>
      <p className="sub">School {entity.code} · term runs {term.start_date} to {term.end_date} · today is {today}</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="cards">
        <div className="card"><div className="k">Time slots</div><div className="v">{slots.length}</div><div className="n">across {new Set(slots.map((s) => s.club)).size} clubs</div></div>
        <div className="card"><div className="k">Places taken</div><div className="v">{sum('enrolled')} / {sum('capacity')}</div><div className="n">students per slot limit</div></div>
        <div className="card"><div className="k">Waitlist</div><div className="v">{sum('waitlisted')}</div><div className="n">children waiting</div></div>
        <div className="card"><div className="k">Not yet invoiced</div><div className="v">{sum('unbilled')}</div><div className="n">places for {toBill[0].n} children</div></div>
        <div className="card"><div className="k">Sessions held</div><div className="v">{sum('held')}</div><div className="n">attendance recorded</div></div>
      </div>

      <div className="panel">
        <div className="row">
          <form action={issueClubInvoicesAction}>
            <input type="hidden" name="termId" value={term.id} />
            <button className="btn" disabled={toBill[0].n === 0}>{toBill[0].n ? `Issue club invoices for ${toBill[0].n} children` : 'All club places invoiced'}</button>
          </form>
          <form action={simulateAttendanceAction}>
            <input type="hidden" name="termId" value={term.id} />
            <button className="btn ghost">Simulate attendance up to today</button>
          </form>
          <span className="muted small">Club fees become invoices with a QR code, like tuition. Waitlisted children are not charged.</span>
        </div>
      </div>

      <div className="panel scroll">
        <h2>Timetable</h2>
        {slots.length === 0 ? <p className="muted">No time slots in this term yet. Add one below.</p> : (
          <table>
            <thead>
              <tr><th>Day</th><th>Time</th><th>Club</th><th>Room</th><th>Instructor</th><th>Levels</th><th className="num">Students</th><th>Fill</th><th className="num">Waitlist</th><th className="num">Fee per term</th><th className="num">Held</th></tr>
            </thead>
            <tbody>
              {slots.map((s) => (
                <tr key={s.id}>
                  <td>{WEEKDAYS[s.weekday]}</td>
                  <td>{s.start_time}–{s.end_time}</td>
                  <td><Link href={`/clubs/slots/${s.id}`}>{s.club}</Link></td>
                  <td>{s.room}</td>
                  <td>{s.instructor} {s.instructor_kind === 'external' && <span className="pill warn">external</span>}</td>
                  <td>{s.levels}</td>
                  <td className="num">{s.enrolled} / {s.capacity}</td>
                  <td><div className="bar"><span style={{ width: `${Math.min(100, (s.enrolled / s.capacity) * 100)}%` }} /></div></td>
                  <td className="num">{s.waitlisted || ''}</td>
                  <td className="num">{fmt(s.fee_per_term)}</td>
                  <td className="num">{s.held} / {s.sessions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <details>
          <summary><strong>Add a time slot</strong> <span className="muted small">· checks that the instructor and the room are free</span></summary>
          <form action={createSlotAction} className="form" style={{ marginTop: 14 }}>
            <input type="hidden" name="termId" value={term.id} />
            <div className="fields">
              <label>Club<select name="clubId">{clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label>Day<select name="weekday">{[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}</select></label>
              <label>Starts<input type="text" name="startTime" defaultValue="16:30" /></label>
              <label>Ends<input type="text" name="endTime" defaultValue="17:30" /></label>
              <label>Room<input type="text" name="room" required /></label>
              <label>Instructor
                <select name="instructorId">{instructors.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.kind})</option>)}</select>
              </label>
              <label>Students per slot<input type="text" name="capacity" defaultValue="10" /></label>
              <label>Fee per term (THB)<input type="text" name="fee" defaultValue="4500" /></label>
            </div>
            <div><button className="btn">Add slot and create its sessions</button></div>
          </form>
        </details>
      </div>
    </>
  );
}
