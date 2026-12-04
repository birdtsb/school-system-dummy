import Link from 'next/link';
import { guard } from '@/lib/auth';
import { notFound } from 'next/navigation';
import { clubEnrolAction, clubSwapAction, clubWithdrawAction } from '../../../actions';
import { WEEKDAYS } from '@/lib/club-rules';
import { currentEntity, demoToday } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Slot = {
  id: number; club_id: number; club: string; term_id: number; term: string; year_id: number; weekday: number; start_time: string; end_time: string;
  room: string; instructor: string; instructor_kind: string; capacity: number; fee_per_term: number; level_ids: number[]; open_to_external: boolean;
  kind: string; fee_basis: string; day_rate: number | null; programme_fee: number | null; own_from: string | null; own_to: string | null;
};
type Member = {
  id: number; child_id: number; code: string; name: string; class_name: string | null; external: boolean; status: string; start_date: string; end_date: string | null;
  reason: string | null; created_at: string; invoice_id: number | null; invoice_number: string | null; invoice_status: string | null;
  swapped_in: boolean; present: number; marked: number;
};
type Session = { id: number; session_date: string; status: string; instructor: string; instructor_present: boolean | null; present: number; marked: number; note: string | null };
type Other = { id: number; weekday: number; start_time: string; end_time: string; capacity: number; enrolled: number };

export default async function SlotPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('clubs');
  const { id } = await params;
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();
  const slot = await one<Slot>(
    `select s.*, c.name as club, c.level_ids, c.open_to_external, c.kind, c.fee_basis, c.day_rate, c.programme_fee, s.start_date as own_from, s.end_date as own_to,
            y.name || ' ' || t.name as term, t.year_id, i.name as instructor, i.kind as instructor_kind
       from club_slot s join club c on c.id = s.club_id join term t on t.id = s.term_id join academic_year y on y.id = t.year_id
       join instructor i on i.id = s.instructor_id
      where s.id = $1 and s.entity_id = $2`, [Number(id), entity.id]);
  if (!slot) notFound();

  const all = await q<Member>(
    `select e.id, e.child_id, c.code, c.name, cy.class_name, c.external, e.status, e.start_date, e.end_date, e.reason, e.created_at,
            e.invoice_id, i.number as invoice_number, i.status as invoice_status, e.swapped_from_id is not null as swapped_in,
            (select count(*) from club_attendance a join club_session x on x.id = a.session_id
              where x.slot_id = e.slot_id and a.child_id = e.child_id and a.status = 'present') as present,
            (select count(*) from club_attendance a join club_session x on x.id = a.session_id
              where x.slot_id = e.slot_id and a.child_id = e.child_id) as marked
       from club_enrolment e
       join child c on c.id = e.child_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = $2
       left join invoice i on i.id = e.invoice_id
      where e.slot_id = $1 order by e.created_at, e.id`, [slot.id, slot.year_id]);
  const members = all.filter((m) => m.status === 'enrolled').sort((a, b) => a.name.localeCompare(b.name));
  const waitlist = all.filter((m) => m.status === 'waitlisted');
  const past = all.filter((m) => m.status === 'swapped_out' || m.status === 'withdrawn');

  const others = await q<Other>(
    `select s.id, s.weekday, s.start_time, s.end_time, s.capacity,
            (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled') as enrolled
       from club_slot s where s.club_id = $1 and s.term_id = $2 and s.id <> $3 order by s.weekday, s.start_time`, [slot.club_id, slot.term_id, slot.id]);
  const eligible = await q<{ id: number; code: string; name: string; class_name: string }>(
    `select c.id, c.code, c.name, coalesce(cy.class_name, 'not a student') as class_name
       from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active'
      where c.entity_id = $1 and c.exit_date is null
        and ((c.external and $3::boolean) or (not c.external and cy.level_id = any($4::int[])))
        and not exists (select 1 from club_enrolment e where e.child_id = c.id and e.slot_id = $5 and e.status in ('enrolled', 'waitlisted'))
      order by c.external, cy.class_name, c.name`, [entity.id, slot.year_id, slot.open_to_external, slot.level_ids ?? [], slot.id]);
  const sessions = await q<Session>(
    `select x.id, x.session_date, x.status, i.name as instructor, x.instructor_present, x.note,
            (select count(*) from club_attendance a where a.session_id = x.id and a.status = 'present') as present,
            (select count(*) from club_attendance a where a.session_id = x.id) as marked
       from club_session x join instructor i on i.id = x.instructor_id where x.slot_id = $1 order by x.session_date`, [slot.id]);
  const next = sessions.find((s) => s.status === 'scheduled' && s.session_date >= today) ?? sessions.find((s) => s.status === 'scheduled');
  const full = members.length >= slot.capacity;

  return (
    <>
      <p className="small"><Link href={`/clubs?term=${slot.term_id}`}>← Timetable</Link> · <Link href={`/clubs/programmes/${slot.club_id}?term=${slot.term_id}`}>{slot.club}: conditions and all days</Link></p>
      <h1>{slot.club} · {WEEKDAYS[slot.weekday]} {slot.start_time}–{slot.end_time}</h1>
      <p className="sub">
        {slot.own_from ? `${slot.own_from} to ${slot.own_to}, billed with ${slot.term}` : slot.term} · {slot.room} · {slot.instructor}{slot.instructor_kind === 'external' ? ' (external)' : ''} ·{' '}
        {slot.fee_basis === 'day' ? `THB ${fmt(slot.day_rate ?? 0)} a day` : slot.fee_basis === 'programme' ? `THB ${fmt(slot.programme_fee ?? 0)} for the programme` : `THB ${fmt(slot.fee_per_term)} per term`}
      </p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="cards">
        <div className="card"><div className="k">Students</div><div className="v">{members.length} / {slot.capacity}</div><div className="n">{full ? 'full' : `${slot.capacity - members.length} seats free`}</div></div>
        <div className="card"><div className="k">Waitlist</div><div className="v">{waitlist.length}</div><div className="n">first in line gets the next seat</div></div>
        <div className="card"><div className="k">Sessions</div><div className="v">{sessions.filter((s) => s.status === 'held').length} / {sessions.filter((s) => s.status !== 'cancelled').length}</div><div className="n">held so far</div></div>
        <div className="card">
          <div className="k">Next session</div><div className="v" style={{ fontSize: 18 }}>{next ? next.session_date : 'none'}</div>
          <div className="n">{next && <Link href={`/clubs/sessions/${next.id}`}>take attendance</Link>}</div>
        </div>
      </div>

      <div className="panel scroll">
        <h2>Members</h2>
        {members.length === 0 ? <p className="muted">Nobody enrolled yet.</p> : (
          <table>
            <thead><tr><th>Child</th><th>Class</th><th>Since</th><th className="num">Attendance</th><th>Invoice</th><th>Change</th></tr></thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td><Link href={`/children/${m.child_id}`}>{m.name}</Link> <span className="muted small">{m.code}</span> {m.swapped_in && <span className="pill warn">swapped in</span>}</td>
                  <td>{m.external ? <span className="pill warn">not a student</span> : m.class_name}</td>
                  <td>{m.start_date}{m.end_date ? ` to ${m.end_date}` : ''}</td>
                  <td className="num">{m.marked ? `${m.present} of ${m.marked}` : ''}</td>
                  <td>
                    {m.invoice_id
                      ? <Link href={`/invoices/${m.invoice_id}`}>{m.invoice_number}</Link>
                      : <span className="muted">not invoiced</span>}
                    {m.invoice_status === 'paid' && <> <span className="pill good">paid</span></>}
                  </td>
                  <td>
                    <details>
                      <summary className="small">Swap or withdraw</summary>
                      {others.length > 0 && (
                        <form action={clubSwapAction} style={{ margin: '8px 0' }}>
                          <input type="hidden" name="slotId" value={slot.id} /><input type="hidden" name="enrolmentId" value={m.id} />
                          <div className="row">
                            <select name="toSlotId" className="pick">
                              {others.map((o) => (
                                <option key={o.id} value={o.id} disabled={o.enrolled >= o.capacity}>
                                  {WEEKDAYS[o.weekday]} {o.start_time} · {o.enrolled >= o.capacity ? 'full' : `${o.capacity - o.enrolled} free`}
                                </option>
                              ))}
                            </select>
                            <input type="date" name="date" className="date" defaultValue={today > m.start_date ? today : ''} required />
                          </div>
                          <div className="row" style={{ marginTop: 6 }}>
                            <input type="text" name="reason" className="reason" placeholder="Extenuating circumstance" required />
                            <button className="btn small">Swap slot from this date</button>
                          </div>
                        </form>
                      )}
                      <form action={clubWithdrawAction} className="row" style={{ marginTop: 6 }}>
                        <input type="hidden" name="slotId" value={slot.id} /><input type="hidden" name="enrolmentId" value={m.id} />
                        <input type="text" name="reason" className="reason" placeholder="Reason for leaving the club" />
                        <button className="btn small danger">Withdraw</button>
                      </form>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form action={clubEnrolAction} className="row" style={{ marginTop: 14 }}>
          <input type="hidden" name="slotId" value={slot.id} />
          <select name="childId" className="pick" defaultValue="" required>
            <option value="" disabled>Choose an eligible child</option>
            {eligible.map((c) => <option key={c.id} value={c.id}>{c.class_name} · {c.name} ({c.code})</option>)}
          </select>
          <button className="btn">{full ? 'Add to waitlist' : 'Enrol'}</button>
          <span className="muted small">Refused if the child has another programme at the same time. To book several days at once, use the programme&apos;s page.</span>
        </form>
      </div>

      {waitlist.length > 0 && (
        <div className="panel scroll">
          <h2>Waitlist</h2>
          <table>
            <thead><tr><th>Position</th><th>Child</th><th>Class</th><th>Asked on</th><th /></tr></thead>
            <tbody>
              {waitlist.map((m, i) => (
                <tr key={m.id}>
                  <td>{i + 1}</td>
                  <td><Link href={`/children/${m.child_id}`}>{m.name}</Link> <span className="muted small">{m.code}</span></td>
                  <td>{m.class_name}</td>
                  <td>{m.created_at.slice(0, 16)}</td>
                  <td>
                    <form action={clubWithdrawAction}>
                      <input type="hidden" name="slotId" value={slot.id} /><input type="hidden" name="enrolmentId" value={m.id} />
                      <input type="hidden" name="reason" value="Left the waitlist" />
                      <button className="btn small ghost">Remove</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel scroll">
        <h2>Sessions</h2>
        <table>
          <thead><tr><th>Date</th><th>Status</th><th>Instructor</th><th className="num">Present</th><th>Note</th><th /></tr></thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td>{s.session_date}</td>
                <td>
                  {s.status === 'held' ? <span className="pill good">held</span>
                    : s.status === 'cancelled' ? <span className="pill bad">cancelled</span>
                      : s.session_date < today ? <span className="pill warn">attendance missing</span> : <span className="pill info">scheduled</span>}
                </td>
                <td>{s.instructor} {s.status === 'held' && !s.instructor_present && <span className="pill bad">absent</span>}</td>
                <td className="num">{s.status === 'held' ? `${s.present} of ${s.marked}` : ''}</td>
                <td className="muted">{s.note ?? ''}</td>
                <td><Link href={`/clubs/sessions/${s.id}`}>{s.status === 'scheduled' ? 'Take attendance' : 'Open'}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {past.length > 0 && (
        <div className="panel scroll">
          <h2>Left this slot</h2>
          <table>
            <thead><tr><th>Child</th><th>From</th><th>To</th><th>How</th><th>Reason</th></tr></thead>
            <tbody>
              {past.map((m) => (
                <tr key={m.id}>
                  <td><Link href={`/children/${m.child_id}`}>{m.name}</Link></td><td>{m.start_date}</td><td>{m.end_date}</td>
                  <td>{m.status === 'swapped_out' ? <span className="pill warn">swapped to another slot</span> : <span className="pill bad">withdrawn</span>}</td>
                  <td className="muted">{m.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
