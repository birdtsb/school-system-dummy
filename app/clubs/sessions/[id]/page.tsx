import Link from 'next/link';
import { canTeachSession } from '@/lib/access';
import { guard } from '@/lib/auth';
import { notFound } from 'next/navigation';
import { cancelSessionAction, clubMakeupAction, saveAttendanceAction } from '../../../actions';
import { dropInAction, moveSessionAction } from '../../../programme-actions';
import { can } from '@/lib/apps';
import { fmt } from '@/lib/money';
import { WEEKDAYS } from '@/lib/club-rules';
import { sessionRoster } from '@/lib/clubs';
import { currentEntity } from '@/lib/context';
import { getDb, one, q } from '@/lib/db';
import { addDays } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Session = {
  id: number; slot_id: number; club_id: number; club: string; session_date: string; status: string; weekday: number; start_time: string; end_time: string;
  room: string; capacity: number; instructor_id: number; slot_instructor_id: number; instructor_present: boolean | null; note: string | null;
  day_rate: number | null; level_ids: number[]; open_to_external: boolean; year_id: number;
};
type Alt = { id: number; session_date: string; weekday: number; start_time: string; capacity: number; expected: number };

export default async function SessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('club_attendance');
  const { id } = await params;
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const s = await one<Session>(
    `select x.id, x.slot_id, sl.club_id, c.name as club, x.session_date, x.status, sl.weekday, sl.start_time, sl.end_time, sl.room, sl.capacity,
            x.instructor_id, sl.instructor_id as slot_instructor_id, x.instructor_present, x.note, c.day_rate, c.level_ids, c.open_to_external, t.year_id
       from club_session x join club_slot sl on sl.id = x.slot_id join club c on c.id = sl.club_id join term t on t.id = sl.term_id
      where x.id = $1 and x.entity_id = $2`, [Number(id), entity.id]);
  if (!s) notFound();
  if (!(await canTeachSession(user, s.id))) notFound();

  const roster = await sessionRoster(await getDb(), s.id);
  const instructors = await q<{ id: number; name: string; kind: string }>('select id, name, kind from instructor where entity_id = $1 and active order by name', [entity.id]);
  // Other sessions of the same club within two weeks either side, still to be held.
  const alternatives = await q<Alt>(
    `select x.id, x.session_date, sl.weekday, sl.start_time, sl.capacity,
            (select count(*) from club_enrolment e where e.slot_id = x.slot_id and e.status in ('enrolled', 'swapped_out', 'withdrawn')
                and e.start_date <= x.session_date and (e.end_date is null or e.end_date >= x.session_date))
            - (select count(*) from club_makeup m where m.from_session_id = x.id)
            + (select count(*) from club_makeup m where m.to_session_id = x.id) as expected
       from club_session x join club_slot sl on sl.id = x.slot_id
      where sl.club_id = $1 and x.entity_id = $2 and x.id <> $3 and x.status = 'scheduled'
        and x.session_date between $4::date and $5::date
      order by x.session_date`, [s.club_id, entity.id, s.id, addDays(s.session_date, -14), addDays(s.session_date, 14)]);

  const office = can(user.role, 'clubs');
  const dropInKids = office && s.day_rate && s.status !== 'cancelled' ? await q<{ id: number; label: string }>(
    `select c.id, coalesce(cy.class_name, 'not a student') || ' · ' || c.name as label
       from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.entity_id = $1 and c.exit_date is null and ((c.external and $3::boolean) or (not c.external and cy.level_id = any($4::int[])))
      order by c.external, cy.class_name, c.name`, [entity.id, s.year_id, s.open_to_external, s.level_ids ?? []]) : [];
  const expected = roster.filter((r) => !r.away_to);
  const cancelled = s.status === 'cancelled';
  const movable = roster.filter((r) => r.kind === 'regular' && !r.away_to);

  return (
    <>
      <p className="small"><Link href={`/clubs/slots/${s.slot_id}`}>← {s.club}, {WEEKDAYS[s.weekday]} {s.start_time}</Link></p>
      <h1>
        {s.club} · {s.session_date}{' '}
        {s.status === 'held' ? <span className="pill good">held</span> : cancelled ? <span className="pill bad">cancelled</span> : <span className="pill info">scheduled</span>}
      </h1>
      <p className="sub">{WEEKDAYS[s.weekday]} {s.start_time}–{s.end_time} · {s.room} · {expected.length} of {s.capacity} students expected</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}
      {cancelled && <div className="err">Cancelled: {s.note}. No attendance is taken and the instructor is not paid for it.</div>}

      {!cancelled && (
        <form action={saveAttendanceAction}>
          <input type="hidden" name="sessionId" value={s.id} />
          <div className="panel scroll">
            <h2>Student attendance</h2>
            {roster.length === 0 ? <p className="muted">Nobody is enrolled for this date.</p> : (
              <table>
                <thead><tr><th>Child</th><th>Class</th><th>Present</th><th>Absent</th><th>Excused</th></tr></thead>
                <tbody>
                  {roster.map((r) => (
                    <tr key={`${r.kind}-${r.child_id}`}>
                      <td>
                        <Link href={`/children/${r.child_id}`}>{r.name}</Link> <span className="muted small">{r.code}</span>{' '}
                        {r.kind === 'guest' && <span className="pill warn">guest from another slot</span>}
                        {r.kind === 'dropin' && <span className="pill info">drop-in</span>}
                        {r.has_alert && <span className="pill bad" title="See the health record">health note</span>}
                      </td>
                      <td>{r.external ? <span className="pill warn">not a student</span> : r.class_name}</td>
                      {r.away_to ? (
                        <td colSpan={3}><span className="pill info">attending {r.away_to} instead</span></td>
                      ) : (
                        ['present', 'absent', 'excused'].map((v) => (
                          <td key={v}><input type="radio" name={`att_${r.child_id}`} value={v} defaultChecked={(r.attendance ?? 'present') === v} aria-label={`${r.name} ${v}`} /></td>
                        ))
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="panel">
            <h2>Instructor attendance</h2>
            <div className="row">
              <select name="instructorId" className="pick" defaultValue={s.instructor_id}>
                {instructors.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.kind}){i.id === s.slot_instructor_id ? ' · scheduled' : ' · substitute'}</option>)}
              </select>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" name="instructorPresent" defaultChecked={s.instructor_present ?? true} /> taught this session
              </label>
              <input type="text" name="note" className="reason" placeholder="Note (optional)" defaultValue={s.status === 'held' ? s.note ?? '' : ''} />
              <button className="btn">Save attendance</button>
            </div>
            <p className="muted small" style={{ marginBottom: 0 }}>
              Saving marks the session as held. The instructor named here is paid for it if &quot;taught this session&quot; is ticked.
            </p>
          </div>
        </form>
      )}

      {dropInKids.length > 0 && (
        <div className="panel">
          <h2>Add a drop-in for this day</h2>
          <form action={dropInAction} className="row">
            <input type="hidden" name="sessionId" value={s.id} />
            <select name="childId" className="pick" defaultValue="" required>
              <option value="" disabled>Child who comes for this day only</option>
              {dropInKids.filter((k) => !roster.some((r) => r.child_id === k.id)).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
            <button className="btn ghost">Add at THB {fmt(s.day_rate ?? 0)}</button>
            <span className="muted small">Charged on the next programme invoice run.</span>
          </form>
        </div>
      )}

      {office && s.status !== 'held' && (
        <div className="panel">
          <h2>Move this session to another date</h2>
          <form action={moveSessionAction} className="row">
            <input type="hidden" name="sessionId" value={s.id} />
            <input type="date" name="newDate" className="date" required aria-label="New date" />
            <input type="text" name="reason" className="reason" placeholder="Reason, e.g. clashes with sports day" required />
            <button className="btn ghost">Move</button>
          </form>
        </div>
      )}

      {s.status === 'scheduled' && (
        <div className="grid2">
          <div className="panel">
            <h2>One-off change for this session</h2>
            {movable.length === 0 || alternatives.length === 0 ? <p className="muted">No other session of this club is available nearby.</p> : (
              <form action={clubMakeupAction}>
                <input type="hidden" name="sessionId" value={s.id} />
                <div className="row" style={{ marginBottom: 8 }}>
                  <select name="childId" className="pick" defaultValue="" required>
                    <option value="" disabled>Child who cannot come</option>
                    {movable.map((r) => <option key={r.child_id} value={r.child_id}>{r.name}</option>)}
                  </select>
                  <select name="toSessionId" className="pick" defaultValue="" required>
                    <option value="" disabled>Attends instead</option>
                    {alternatives.map((a) => (
                      <option key={a.id} value={a.id} disabled={a.expected >= a.capacity}>
                        {WEEKDAYS[a.weekday].slice(0, 3)} {a.session_date} {a.start_time} · {a.expected >= a.capacity ? 'full' : `${a.capacity - a.expected} free`}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row">
                  <input type="text" name="reason" className="reason" placeholder="Extenuating circumstance" required />
                  <button className="btn ghost">Move for this session only</button>
                </div>
              </form>
            )}
            <p className="muted small" style={{ marginBottom: 0 }}>The child is excused here and joins the other session as a guest, if it has a free seat that day.</p>
          </div>
          <div className="panel">
            <h2>Cancel this session</h2>
            <form action={cancelSessionAction} className="row">
              <input type="hidden" name="sessionId" value={s.id} />
              <input type="text" name="reason" className="reason" placeholder="Reason, e.g. public holiday" required />
              <button className="btn danger">Cancel session</button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
