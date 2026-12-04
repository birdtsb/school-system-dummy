import Link from 'next/link';
import { createEventAction, deleteEventAction } from '../ops-actions';
import { guard } from '@/lib/auth';
import { eventsFor, KIND_LABEL, type CalEvent } from '@/lib/calendar';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { addMonths } from '@/lib/finance-rules';
import { addDays } from '@/lib/money';

export const dynamic = 'force-dynamic';

const TONE: Record<string, string> = { holiday: 'bad', event: 'info', meeting: 'warn', deadline: 'warn', term: 'good', fees: 'warn' };

export default async function Calendar({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string; err?: string }> }) {
  const user = await guard('calendar');
  const { month: monthParam, msg, err } = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const month = /^\d{4}-\d{2}$/.test(monthParam ?? '') ? monthParam! : today.slice(0, 7);
  const first = `${month}-01`;
  const last = addDays(addMonths(first, 1), -1);
  const events = await eventsFor(await getDb(), user, entity.id, year.id, first, last);
  const canEdit = ['owner', 'director', 'admin'].includes(user.role);
  const levels = canEdit ? await q<{ id: number; name: string }>('select id, name from level order by sort') : [];
  const classes = canEdit ? await q<{ id: number; name: string }>('select id, name from class where entity_id = $1 and year_id = $2 order by level_id, name', [entity.id, year.id]) : [];

  // Weeks run Monday to Sunday; days outside the month are left blank.
  const lead = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const days = Number(last.slice(8));
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  const on = (d: string) => events.filter((e) => e.start_date <= d && e.end_date >= d);
  const title = new Date(first + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const Chip = ({ e }: { e: CalEvent }) => <span className={`chip pill ${TONE[e.kind]}`} title={`${e.who}${e.detail ? `: ${e.detail}` : ''}`}>{e.start_time ? `${e.start_time} ` : ''}{e.title}</span>;

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{title}</h1>
        <div className="row">
          <Link href={`/calendar?month=${addMonths(first, -1).slice(0, 7)}`} className="btn small ghost">← Earlier</Link>
          <Link href={`/calendar?month=${today.slice(0, 7)}`} className="btn small ghost">This month</Link>
          <Link href={`/calendar?month=${addMonths(first, 1).slice(0, 7)}`} className="btn small ghost">Later →</Link>
        </div>
      </div>
      <p className="sub">
        School {entity.code} · {user.role === 'parent' ? "whole-school dates, your children's classes and your own payment dates" : user.role === 'teacher' ? 'whole-school dates, staff dates and your own classes' : 'every date in the school'}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="panel cal-grid-wrap">
        <div className="cal-grid">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-head">{d}</div>)}
          {cells.map((d, i) => (
            <div key={i} className={`cal-cell ${d === null ? 'blank' : ''} ${d === today ? 'today' : ''} ${i % 7 > 4 ? 'weekend' : ''} ${d && on(d).some((e) => e.closes_school) ? 'closed' : ''}`}>
              {d && <div className="cal-day">{Number(d.slice(8))}</div>}
              {d && on(d).map((e, j) => <Chip key={j} e={e} />)}
            </div>
          ))}
        </div>
      </div>

      <div className="panel scroll">
        <h2>This month in order</h2>
        {events.length === 0 ? <p className="muted">Nothing on the calendar this month.</p> : (
          <table>
            <thead><tr><th>Date</th><th>What</th><th>Type</th><th>For</th>{canEdit && <th />}</tr></thead>
            <tbody>
              {events.map((e, i) => (
                <tr key={i}>
                  <td>{e.start_date}{e.end_date !== e.start_date ? ` to ${e.end_date}` : ''}{e.start_time ? ` · ${e.start_time}` : ''}</td>
                  <td><strong>{e.title}</strong>{e.detail && <div className="muted small">{e.detail}</div>}</td>
                  <td><span className={`pill ${TONE[e.kind]}`}>{KIND_LABEL[e.kind]}</span> {e.closes_school && <span className="pill bad">school closed</span>}</td>
                  <td>{e.who}</td>
                  {canEdit && (
                    <td>
                      {e.id && (
                        <form action={deleteEventAction}><input type="hidden" name="eventId" value={e.id} /><input type="hidden" name="month" value={month} /><button className="btn small ghost">Remove</button></form>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {canEdit && (
        <div className="panel">
          <h2>Add to the calendar</h2>
          <form action={createEventAction} className="form wide">
            <fieldset>
              <legend>1. What and for whom</legend>
              <div className="fields">
                <label>Title<input type="text" name="title" required /></label>
                <label>Type<select name="kind"><option value="event">Event</option><option value="meeting">Meeting</option><option value="holiday">Holiday</option><option value="deadline">Deadline</option></select></label>
                <label>For
                  <select name="audience">
                    <option value="school">Whole school</option>
                    <option value="staff">Staff only</option>
                    <optgroup label="One level">{levels.map((l) => <option key={l.id} value={`level:${l.id}`}>{l.name}</option>)}</optgroup>
                    <optgroup label="One class">{classes.map((c) => <option key={c.id} value={`class:${c.id}`}>{c.name}</option>)}</optgroup>
                  </select>
                </label>
              </div>
              <label style={{ marginTop: 12 }}>Details<input type="text" name="detail" /></label>
            </fieldset>
            <fieldset>
              <legend>2. When</legend>
              <div className="fields">
                <label>First day<input type="date" name="startDate" defaultValue={month === today.slice(0, 7) ? today : first} required /></label>
                <label>Last day (if more than one)<input type="date" name="endDate" /></label>
                <label>Start time (optional)<input type="text" name="startTime" placeholder="09:00" /></label>
              </div>
              <label className="check"><input type="checkbox" name="closesSchool" /><span>The school is closed: no register, no programme sessions, and the day is not counted as leave</span></label>
            </fieldset>
            <div><button className="btn">Add</button></div>
          </form>
        </div>
      )}
    </>
  );
}
