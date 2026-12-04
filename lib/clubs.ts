// Programmes outside the classroom: clubs, after-school care, holiday daycare and camps.
// They share one structure: a programme has time slots, a slot has dated sessions, children
// are enrolled in slots, attendance is taken per session, and fees go through the one invoice engine.

import { closedDates } from './calendar';
import { clubFee, overlaps, sessionDates } from './club-rules';
import { applyFamilyCredit, log, newInvoiceNumber } from './collection';
import { getDb, type Queryable } from './db';
import { addDays, fmt } from './money';
import { rulesFor } from './settings';

export const KINDS: Record<string, string> = { club: 'Club', after_school: 'After-school care', holiday_care: 'Holiday daycare', camp: 'Camp' };
export const CARE_KINDS = ['after_school', 'holiday_care'];
export const FEE_BASIS: Record<string, string> = { slot_term: 'per weekly slot, per term', day: 'per day booked', programme: 'one fee for the whole programme' };

export type Slot = {
  id: number; club_id: number; club_name: string; kind: string; term_id: number; year_id: number; from_date: string; to_date: string;
  weekday: number; start_time: string; end_time: string; room: string; instructor_id: number; capacity: number; fee_per_term: number;
  level_ids: number[]; open_to_external: boolean; fee_basis: string; day_rate: number | null; programme_fee: number | null; enrolled: number;
};

// A slot runs over the term's dates unless it has dates of its own (holiday programmes).
export const SLOT_SQL = `
  select s.id, s.entity_id, s.club_id, s.term_id, s.weekday, s.start_time, s.end_time, s.room, s.instructor_id, s.capacity, s.fee_per_term,
         c.name as club_name, c.kind, c.level_ids, c.open_to_external, c.fee_basis, c.day_rate, c.programme_fee, t.year_id,
         coalesce(s.start_date, t.start_date) as from_date, coalesce(s.end_date, t.end_date) as to_date,
         (select count(*) from club_enrolment e where e.slot_id = s.id and e.status = 'enrolled') as enrolled
    from club_slot s join club c on c.id = s.club_id join term t on t.id = s.term_id`;

export async function slotById(tx: Queryable, entityId: number, slotId: number): Promise<Slot | undefined> {
  return (await tx.query<Slot>(`${SLOT_SQL} where s.id = $1 and s.entity_id = $2`, [slotId, entityId])).rows[0];
}

/** Another club, camp or daycare the child attends at an overlapping time on the same weekday, in dates that overlap. */
async function childClash(tx: Queryable, childId: number, slot: Slot, ignoreSlotId: number | null, from: string = slot.from_date, to: string = slot.to_date): Promise<string | null> {
  // Care is supervision that wraps around a club or a camp, so it never clashes with one.
  if (CARE_KINDS.includes(slot.kind)) return null;
  const others = (await tx.query<{ club_name: string; start_time: string; end_time: string; id: number }>(
    `select s.id, c.name as club_name, s.start_time, s.end_time
       from club_enrolment e join club_slot s on s.id = e.slot_id join club c on c.id = s.club_id join term t on t.id = s.term_id
      where e.child_id = $1 and e.status = 'enrolled' and s.weekday = $2 and s.id <> $3 and c.kind not in ('after_school', 'holiday_care')
        and greatest(e.start_date, coalesce(s.start_date, t.start_date)) <= $5::date
        and coalesce(e.end_date, s.end_date, t.end_date) >= $4::date`,
    [childId, slot.weekday, slot.id, from, to])).rows;
  const hit = others.find((o) => o.id !== ignoreSlotId && overlaps(o.start_time, o.end_time, slot.start_time, slot.end_time));
  return hit ? `Timetable clash with ${hit.club_name} (${hit.start_time} to ${hit.end_time}).` : null;
}

// -------------------------------------------------------------------- scheduling

export type SlotInput = {
  clubId: number; termId: number; weekday: number; startTime: string; endTime: string;
  room: string; instructorId: number; capacity: number; feePerTerm: number;
  startDate?: string | null; endDate?: string | null; // own dates, for a holiday programme
};

const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Who or what a slot would double-book: the same instructor or the same room, same weekday, overlapping time and dates. */
export async function slotConflict(tx: Queryable, entityId: number, a: { termId: number; weekday: number; startTime: string; endTime: string; room: string; instructorId: number; from: string; to: string }, ignoreSlotId: number | null): Promise<string | null> {
  const sameDay = (await tx.query<{ id: number; club_name: string; start_time: string; end_time: string; room: string; instructor_id: number; instructor: string }>(
    `select s.id, c.name as club_name, s.start_time, s.end_time, s.room, s.instructor_id, i.name as instructor
       from club_slot s join club c on c.id = s.club_id join term t on t.id = s.term_id join instructor i on i.id = s.instructor_id
      where s.entity_id = $1 and s.weekday = $2 and c.active
        and coalesce(s.start_date, t.start_date) <= $4::date and coalesce(s.end_date, t.end_date) >= $3::date`, [entityId, a.weekday, a.from, a.to])).rows;
  for (const o of sameDay) {
    if (o.id === ignoreSlotId || !overlaps(o.start_time, o.end_time, a.startTime, a.endTime)) continue;
    if (o.instructor_id === a.instructorId) return `${o.instructor} already runs ${o.club_name} from ${o.start_time} to ${o.end_time} that day.`;
    if (o.room.toLowerCase() === a.room.trim().toLowerCase()) return `${o.room} is already used by ${o.club_name} from ${o.start_time} to ${o.end_time} that day.`;
  }
  return null;
}

/** Create the dated sessions of a slot from a date onwards, leaving out days the school is closed and dates that already exist. */
export async function createSessions(tx: Queryable, entityId: number, slotId: number, weekday: number, from: string, to: string, instructorId: number): Promise<number> {
  const closed = await closedDates(tx, entityId, from, to);
  let n = 0;
  for (const date of sessionDates(from, to, weekday).filter((d) => !closed.has(d))) {
    const r = await tx.query<{ id: number }>(
      'insert into club_session (entity_id, slot_id, session_date, instructor_id) values ($1, $2, $3, $4) on conflict (slot_id, session_date) do nothing returning id', [entityId, slotId, date, instructorId]);
    n += r.rows.length;
  }
  return n;
}

/**
 * Add a time slot and its dated sessions. A double-booked instructor or room is refused, unless
 * allowClash is set: then the slot is created and the clash is returned as a warning to sort out later.
 */
export async function insertSlot(tx: Queryable, entityId: number, a: SlotInput, allowClash: boolean): Promise<{ error?: string; warning?: string; slotId?: number }> {
  if (!(a.weekday >= 1 && a.weekday <= 5)) return { error: 'Choose a weekday.' };
  if (!isTime(a.startTime) || !isTime(a.endTime) || a.startTime >= a.endTime) return { error: 'The end time must be after the start time, as HH:MM.' };
  if (!a.room.trim()) return { error: 'A room is required.' };
  if (!(a.capacity > 0)) return { error: 'The number of children per slot must be at least 1.' };
  const term = (await tx.query<{ start_date: string; end_date: string }>('select start_date, end_date from term where id = $1', [a.termId])).rows[0];
  const club = (await tx.query<{ name: string }>('select name from club where id = $1 and entity_id = $2', [a.clubId, entityId])).rows[0];
  const inst = (await tx.query<{ name: string }>('select name from instructor where id = $1 and entity_id = $2', [a.instructorId, entityId])).rows[0];
  if (!term || !club || !inst) return { error: 'Choose a programme, a term and who runs it.' };
  const from = a.startDate || term.start_date;
  const to = a.endDate || term.end_date;
  if (to < from) return { error: 'The last day is before the first day.' };
  const conflict = await slotConflict(tx, entityId, { ...a, from, to }, null);
  if (conflict && !allowClash) return { error: conflict };
  const slotId = (await tx.query<{ id: number }>(
    `insert into club_slot (entity_id, club_id, term_id, weekday, start_time, end_time, room, instructor_id, capacity, fee_per_term, start_date, end_date)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [entityId, a.clubId, a.termId, a.weekday, a.startTime, a.endTime, a.room.trim(), a.instructorId, a.capacity, a.feePerTerm, a.startDate || null, a.endDate || null])).rows[0].id;
  await createSessions(tx, entityId, slotId, a.weekday, from, to, a.instructorId);
  await log(tx, 'club_slot_created', `${club.name} slot ${slotId}`, '', entityId);
  return { slotId, warning: conflict ?? undefined };
}

/** Add one time slot to an existing programme. Refuses a double-booked instructor or room. */
export async function createSlot(entityId: number, a: SlotInput): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => (await insertSlot(tx, entityId, a, false)).error ?? null);
}

// --------------------------------------------------------------------- enrolment

/** Fill free seats from the waitlist, oldest request first, skipping anyone who now has a clash. */
async function promoteWaitlist(tx: Queryable, entityId: number, slotId: number, date: string): Promise<void> {
  for (;;) {
    const slot = await slotById(tx, entityId, slotId);
    if (!slot || slot.enrolled >= slot.capacity) return;
    const waiting = (await tx.query<{ id: number; child_id: number }>(
      "select id, child_id from club_enrolment where slot_id = $1 and status = 'waitlisted' order by created_at, id", [slotId])).rows;
    let promoted = false;
    for (const w of waiting) {
      if (await childClash(tx, w.child_id, slot, null)) continue;
      const start = date < slot.from_date ? slot.from_date : date;
      await tx.query("update club_enrolment set status = 'enrolled', start_date = $2, billed_from = $2 where id = $1", [w.id, start]);
      await log(tx, 'club_waitlist_promoted', `child ${w.child_id}`, `${slot.club_name} slot ${slotId}`);
      promoted = true;
      break;
    }
    if (!promoted) return;
  }
}

export type DateRange = { from: string; to: string };

/**
 * Put one child into one slot. Without dates the child joins for the rest of the slot's run, and waits
 * on the list if it is full. With dates (holiday daycare) the booking covers those days only and is
 * refused when the slot is full on them.
 */
export async function enrolTx(tx: Queryable, entityId: number, childId: number, slot: Slot, today: string, now: string, range: DateRange | null = null): Promise<{ error?: string; status?: 'enrolled' | 'waitlisted' }> {
  const child = (await tx.query<{ name: string; external: boolean; level_id: number | null; exit_date: string | null }>(
    `select c.name, c.external, c.exit_date, cy.level_id
       from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $3 and cy.status = 'active'
      where c.id = $1 and c.entity_id = $2`, [childId, entityId, slot.year_id])).rows[0];
  if (!child) return { error: 'Choose a child.' };
  if (child.external) {
    if (!slot.open_to_external) return { error: `${slot.club_name} is for the school's own students only.` };
  } else {
    if (!child.level_id) return { error: `${child.name} has no class place this year.` };
    if (!(slot.level_ids ?? []).includes(child.level_id)) return { error: `${child.name} is not in a level ${slot.club_name} accepts.` };
  }
  const live = (await tx.query<{ status: string }>(
    "select status from club_enrolment where child_id = $1 and slot_id = $2 and status in ('enrolled', 'waitlisted')", [childId, slot.id])).rows[0];
  if (live) return { error: `${child.name} is already ${live.status === 'enrolled' ? 'booked in this slot' : 'on the waitlist for this slot'}. Change that booking instead of adding another.` };

  let start = today < slot.from_date ? slot.from_date : today;
  let end: string | null = null;
  if (range) {
    start = range.from < slot.from_date ? slot.from_date : range.from;
    end = range.to > slot.to_date ? slot.to_date : range.to;
    if (end < start) return { error: 'Those dates are outside the programme.' };
  }
  const clash = await childClash(tx, childId, slot, null, start, end ?? slot.to_date);
  if (clash) return { error: clash };

  let status: 'enrolled' | 'waitlisted' = slot.enrolled < slot.capacity ? 'enrolled' : 'waitlisted';
  if (range) {
    const taken = (await tx.query<{ n: number }>(
      `select count(*) as n from club_enrolment e where e.slot_id = $1 and e.status = 'enrolled' and e.start_date <= $3::date and coalesce(e.end_date, $4::date) >= $2::date`,
      [slot.id, start, end, slot.to_date])).rows[0].n;
    if (taken >= slot.capacity) return { error: `${slot.club_name} is full on those dates (${slot.capacity} children).` };
    status = 'enrolled';
  }
  await tx.query(
    `insert into club_enrolment (entity_id, child_id, slot_id, status, start_date, end_date, billed_from, created_at) values ($1, $2, $3, $4, $5, $6, $5, $7)`,
    [entityId, childId, slot.id, status, start, end, now]);
  await log(tx, 'club_enrolment', child.name, `${slot.club_name} slot ${slot.id}: ${status}${range ? `, ${start} to ${end}` : ''}`, entityId);
  return { status };
}

/** Enrol a child in a slot, or put them on the waitlist when it is full. */
export async function enrolInClub(entityId: number, childId: number, slotId: number, today: string, now: string): Promise<{ error?: string; status?: 'enrolled' | 'waitlisted' }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const slot = await slotById(tx, entityId, slotId);
    if (!slot) return { error: 'Slot not found.' };
    return enrolTx(tx, entityId, childId, slot, today, now);
  });
}

export async function withdrawFromClub(entityId: number, enrolmentId: number, date: string, reason: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const e = (await tx.query<{ slot_id: number; status: string; child_id: number }>(
      'select slot_id, status, child_id from club_enrolment where id = $1 and entity_id = $2', [enrolmentId, entityId])).rows[0];
    if (!e || !['enrolled', 'waitlisted'].includes(e.status)) return 'That enrolment is not active.';
    // A child who only ever waited never attended, so their date range is left empty.
    await tx.query(
      `update club_enrolment set status = 'withdrawn', reason = $3,
              end_date = case when status = 'waitlisted' then start_date - 1 else $2::date end
        where id = $1`, [enrolmentId, addDays(date, -1), reason.trim() || 'Withdrawn']);
    await log(tx, 'club_withdrawal', `child ${e.child_id}`, `slot ${e.slot_id}`);
    await promoteWaitlist(tx, entityId, e.slot_id, date);
    return null;
  });
}

// ------------------------------------------------------------------------- swaps

/**
 * Permanent swap to another time slot of the same club, from a date. The fee already billed
 * carries over, so the family is not charged twice. The seat left behind goes to the waitlist.
 */
export async function swapSlot(entityId: number, enrolmentId: number, toSlotId: number, date: string, reason: string, now: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const e = (await tx.query<{ child_id: number; slot_id: number; status: string; start_date: string; billed_from: string; invoice_id: number | null }>(
      'select * from club_enrolment where id = $1 and entity_id = $2', [enrolmentId, entityId])).rows[0];
    if (!e || e.status !== 'enrolled') return 'Only a current enrolment can be swapped.';
    const from = await slotById(tx, entityId, e.slot_id);
    const to = await slotById(tx, entityId, toSlotId);
    if (!from || !to) return 'Choose a slot.';
    if (to.id === from.id) return 'The child is already in that slot.';
    if (to.club_id !== from.club_id || to.term_id !== from.term_id) return 'A swap stays within the same club and term. For a different club, withdraw and enrol again.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'A date is required.';
    if (date <= e.start_date) return `The swap date must be after ${e.start_date}, when this enrolment started.`;
    if (!reason.trim()) return 'A reason is required, because swaps are for extenuating circumstances.';
    const already = (await tx.query<{ status: string }>(
      "select status from club_enrolment where child_id = $1 and slot_id = $2 and status in ('enrolled', 'waitlisted')", [e.child_id, to.id])).rows[0];
    if (already) return already.status === 'enrolled' ? 'The child already attends that slot as well.' : 'The child is already on the waitlist for that slot.';
    if (to.enrolled >= to.capacity) return `That slot is full (${to.capacity} students).`;
    const clash = await childClash(tx, e.child_id, to, from.id);
    if (clash) return clash;

    await tx.query("update club_enrolment set status = 'swapped_out', end_date = $2, reason = $3 where id = $1", [enrolmentId, addDays(date, -1), reason.trim()]);
    await tx.query(
      `insert into club_enrolment (entity_id, child_id, slot_id, status, start_date, billed_from, invoice_id, swapped_from_id, reason, created_at)
       values ($1, $2, $3, 'enrolled', $4, $5, $6, $7, $8, $9)`,
      [entityId, e.child_id, toSlotId, date, e.billed_from, e.invoice_id, enrolmentId, reason.trim(), now]);
    await log(tx, 'club_swap', `child ${e.child_id}`, `slot ${from.id} to ${to.id} from ${date}: ${reason.trim()}`);
    await promoteWaitlist(tx, entityId, from.id, date);
    return null;
  });
}

export type RosterRow = {
  child_id: number; code: string; name: string; class_name: string | null; external: boolean; has_alert: boolean;
  kind: 'regular' | 'guest' | 'dropin'; away_to: string | null; attendance: string | null;
};

/** Who is expected at a session: regular members on that date, minus those making it up elsewhere, plus guests. */
export async function sessionRoster(tx: Queryable, sessionId: number): Promise<RosterRow[]> {
  return (await tx.query<RosterRow>(
    `with s as (
       select cs.id, cs.slot_id, cs.session_date, t.year_id
         from club_session cs join club_slot sl on sl.id = cs.slot_id join term t on t.id = sl.term_id where cs.id = $1)
     select c.id as child_id, c.code, c.name, cy.class_name, c.external, x.kind, x.away_to, a.status as attendance,
            (c.medical_notes is not null or exists (select 1 from health_profile h where h.child_id = c.id and (h.allergies is not null or h.conditions is not null))) as has_alert
       from (
         select e.child_id, 'regular' as kind,
                (select to_char(ts.session_date, 'YYYY-MM-DD') from club_makeup m join club_session ts on ts.id = m.to_session_id
                  where m.child_id = e.child_id and m.from_session_id = s.id) as away_to
           from club_enrolment e, s
          where e.slot_id = s.slot_id and e.status in ('enrolled', 'swapped_out', 'withdrawn')
            and e.start_date <= s.session_date and (e.end_date is null or e.end_date >= s.session_date)
         union all
         select m.child_id, 'guest', null from club_makeup m, s where m.to_session_id = s.id
         union all
         select d.child_id, 'dropin', null from club_dropin d, s where d.session_id = s.id
       ) x
       join child c on c.id = x.child_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = (select year_id from s)
       left join club_attendance a on a.session_id = $1 and a.child_id = c.id
      order by case x.kind when 'regular' then 1 when 'guest' then 2 else 3 end, c.name`, [sessionId])).rows;
}

/** One-off change: the child misses one session and attends another session of the same club instead. */
export async function makeUpSession(entityId: number, childId: number, fromSessionId: number, toSessionId: number, reason: string, now: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    type S = { id: number; slot_id: number; club_id: number; status: string; session_date: string; capacity: number };
    const load = async (id: number) => (await tx.query<S>(
      `select cs.id, cs.slot_id, sl.club_id, cs.status, cs.session_date, sl.capacity
         from club_session cs join club_slot sl on sl.id = cs.slot_id where cs.id = $1 and cs.entity_id = $2`, [id, entityId])).rows[0];
    const from = await load(fromSessionId);
    const to = await load(toSessionId);
    if (!from || !to) return 'Choose the session to attend instead.';
    if (!reason.trim()) return 'A reason is required, because swaps are for extenuating circumstances.';
    if (to.club_id !== from.club_id) return 'The other session must be the same club.';
    if (to.id === from.id) return 'Choose a different session.';
    if (to.status !== 'scheduled') return 'That session has already been held or was cancelled.';
    const fromRoster = await sessionRoster(tx, from.id);
    const me = fromRoster.find((r) => r.child_id === childId && r.kind === 'regular');
    if (!me) return 'The child is not a member of this session.';
    if (me.away_to) return `The child is already moved to ${me.away_to} for this session.`;
    const toRoster = await sessionRoster(tx, to.id);
    if (toRoster.some((r) => r.child_id === childId)) return 'The child is already expected at that session.';
    const expected = toRoster.filter((r) => !r.away_to).length;
    if (expected >= to.capacity) return `That session is full (${to.capacity} students).`;

    await tx.query(
      'insert into club_makeup (entity_id, child_id, from_session_id, to_session_id, reason, created_at) values ($1, $2, $3, $4, $5, $6)',
      [entityId, childId, from.id, to.id, reason.trim(), now]);
    await tx.query(
      "insert into club_attendance values ($1, $2, 'excused') on conflict (session_id, child_id) do update set status = 'excused'", [from.id, childId]);
    await log(tx, 'club_makeup', `child ${childId}`, `session ${from.id} to ${to.id}: ${reason.trim()}`);
    return null;
  });
}

// -------------------------------------------------------------------- attendance

/** Record who came, and whether the instructor taught. Marks the session held; that is what instructor pay counts. */
export async function saveAttendance(
  entityId: number, sessionId: number, marks: Record<number, string>, instructorId: number, instructorPresent: boolean, note: string,
): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const s = (await tx.query<{ status: string }>('select status from club_session where id = $1 and entity_id = $2', [sessionId, entityId])).rows[0];
    if (!s) return 'Session not found.';
    if (s.status === 'cancelled') return 'A cancelled session has no attendance.';
    const inst = (await tx.query<{ id: number }>('select id from instructor where id = $1 and entity_id = $2', [instructorId, entityId])).rows[0];
    if (!inst) return 'Choose the instructor who taught.';
    for (const r of await sessionRoster(tx, sessionId)) {
      const status = r.away_to ? 'excused' : ['present', 'absent', 'excused'].includes(marks[r.child_id]) ? marks[r.child_id] : 'absent';
      await tx.query(
        'insert into club_attendance values ($1, $2, $3) on conflict (session_id, child_id) do update set status = excluded.status', [sessionId, r.child_id, status]);
    }
    await tx.query("update club_session set status = 'held', instructor_id = $2, instructor_present = $3, note = $4 where id = $1",
      [sessionId, instructorId, instructorPresent, note.trim() || null]);
    return null;
  });
}

export async function cancelSession(entityId: number, sessionId: number, reason: string): Promise<string | null> {
  if (!reason.trim()) return 'A reason is required to cancel a session.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const r = await tx.query<{ id: number }>(
      "update club_session set status = 'cancelled', instructor_present = null, note = $3 where id = $1 and entity_id = $2 and status <> 'cancelled' returning id",
      [sessionId, entityId, reason.trim()]);
    if (!r.rows[0]) return 'Session not found, or already cancelled.';
    await tx.query('delete from club_attendance where session_id = $1', [sessionId]);
    await log(tx, 'club_session_cancelled', `session ${sessionId}`, reason.trim());
    return null;
  });
}

/** Dummy only: fill in attendance for every scheduled session before a date, so the reports have data. */
export async function simulateAttendance(entityId: number, before: string): Promise<number> {
  const db = await getDb();
  const sessions = (await db.query<{ id: number; instructor_id: number }>(
    "select id, instructor_id from club_session where entity_id = $1 and status = 'scheduled' and session_date < $2 order by session_date, id", [entityId, before])).rows;
  for (const s of sessions) {
    if (Math.random() < 0.04) { await cancelSession(entityId, s.id, 'Public holiday (simulated)'); continue; }
    const marks: Record<number, string> = {};
    for (const r of await sessionRoster(db, s.id)) {
      const x = Math.random();
      marks[r.child_id] = x < 0.88 ? 'present' : x < 0.95 ? 'absent' : 'excused';
    }
    await saveAttendance(entityId, s.id, marks, s.instructor_id, Math.random() < 0.95, '');
  }
  return sessions.length;
}

// ----------------------------------------------------------------------- billing

type ToBill = {
  enrolment_id: number; child_id: number; family_id: number; code: string; slot_id: number; club_id: number; club_name: string; fee_basis: string;
  day_rate: number | null; programme_fee: number | null; weekday: number; start_time: string; end_time: string; fee_per_term: number;
  billed_from: string; start_date: string; end_date: string | null;
};
type DropIn = { id: number; child_id: number; family_id: number; code: string; club_name: string; session_date: string; fee: number };
type InvLine = { description: string; unit: number; num: number; den: number; net: number };

/**
 * One programme invoice per child for everything enrolled and not yet billed in the term:
 * weekly slots at the term fee (part-term for a late joiner), booked days at the day rate,
 * a whole-programme fee once, and drop-in days. They go through the same invoice, QR and
 * receipt path as tuition (spec principle 2).
 */
export async function issueClubInvoices(entityId: number, termId: number, issueDate: string): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const term = (await tx.query<{ seq: number; year_name: string }>(
      'select t.seq, y.name as year_name from term t join academic_year y on y.id = t.year_id where t.id = $1', [termId])).rows[0];
    const rules = await rulesFor(tx, entityId);
    const rows = (await tx.query<ToBill>(
      `select e.id as enrolment_id, e.child_id, c.family_id, c.code, s.id as slot_id, cl.id as club_id, cl.name as club_name, cl.fee_basis, cl.day_rate, cl.programme_fee,
              s.weekday, s.start_time, s.end_time, s.fee_per_term, e.billed_from, e.start_date, e.end_date
         from club_enrolment e join club_slot s on s.id = e.slot_id join club cl on cl.id = s.club_id join child c on c.id = e.child_id
        where e.entity_id = $1 and s.term_id = $2 and e.status = 'enrolled' and e.invoice_id is null
        order by c.code, cl.id, s.weekday, e.id`, [entityId, termId])).rows;
    const dropins = (await tx.query<DropIn>(
      `select d.id, d.child_id, c.family_id, c.code, cl.name as club_name, x.session_date, d.fee
         from club_dropin d join club_session x on x.id = d.session_id join club_slot s on s.id = x.slot_id join club cl on cl.id = s.club_id join child c on c.id = d.child_id
        where d.entity_id = $1 and s.term_id = $2 and d.invoice_id is null order by c.code, x.session_date`, [entityId, termId])).rows;

    const children = new Map<number, { family_id: number; code: string; rows: ToBill[]; dropins: DropIn[] }>();
    const bucket = (r: { child_id: number; family_id: number; code: string }) =>
      children.get(r.child_id) ?? children.set(r.child_id, { family_id: r.family_id, code: r.code, rows: [], dropins: [] }).get(r.child_id)!;
    for (const r of rows) bucket(r).rows.push(r);
    for (const d of dropins) bucket(d).dropins.push(d);

    const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    let issued = 0;
    for (const [childId, b] of children) {
      const lines: InvLine[] = [];
      // Weekly slots: one line each.
      for (const r of b.rows.filter((x) => x.fee_basis === 'slot_term')) {
        const n = (await tx.query<{ total: number; remaining: number }>(
          `select count(*) as total, count(*) filter (where session_date >= $2::date) as remaining
             from club_session where slot_id = $1 and status <> 'cancelled'`, [r.slot_id, r.billed_from])).rows[0];
        const part = n.remaining < n.total;
        lines.push({
          description: `${r.club_name} · ${DAY[r.weekday]} ${r.start_time}–${r.end_time}${part ? ` (${n.remaining} of ${n.total} sessions)` : ''}`,
          unit: r.fee_per_term, num: part ? n.remaining : 1, den: part ? n.total : 1, net: clubFee(r.fee_per_term, n.remaining, n.total, rules.programmeRounding),
        });
      }
      // Booked by the day, or one fee for the programme: one line per programme.
      for (const clubId of [...new Set(b.rows.filter((x) => x.fee_basis !== 'slot_term').map((x) => x.club_id))]) {
        const mine = b.rows.filter((x) => x.club_id === clubId);
        const first = mine[0];
        if (first.fee_basis === 'day') {
          let days = 0;
          let from = mine[0].start_date;
          let to = mine[0].end_date ?? mine[0].start_date;
          for (const r of mine) {
            days += (await tx.query<{ n: number }>(
              `select count(*) as n from club_session where slot_id = $1 and status <> 'cancelled' and session_date >= $2::date and ($3::date is null or session_date <= $3::date)`,
              [r.slot_id, r.start_date, r.end_date])).rows[0].n;
            if (r.start_date < from) from = r.start_date;
            if ((r.end_date ?? to) > to) to = r.end_date ?? to;
          }
          const rate = first.day_rate ?? 0;
          if (days > 0) lines.push({ description: `${first.club_name} · ${days} ${days === 1 ? 'day' : 'days'} at THB ${fmt(rate)}, ${from} to ${to}`, unit: rate, num: days, den: 1, net: days * rate });
        } else {
          const already = (await tx.query<{ n: number }>(
            `select count(*) as n from club_enrolment e join club_slot s on s.id = e.slot_id where e.child_id = $1 and s.club_id = $2 and e.invoice_id is not null`, [childId, clubId])).rows[0].n;
          if (!already) lines.push({ description: `${first.club_name} · programme fee`, unit: first.programme_fee ?? 0, num: 1, den: 1, net: first.programme_fee ?? 0 });
        }
      }
      for (const d of b.dropins) lines.push({ description: `${d.club_name} · drop-in on ${d.session_date}`, unit: d.fee, num: 1, den: 1, net: d.fee });
      if (lines.length === 0) {
        // Nothing new to charge (days added to a programme already paid for as a whole): tie them to that invoice.
        for (const r of b.rows) {
          await tx.query(
            `update club_enrolment set invoice_id = (select max(e2.invoice_id) from club_enrolment e2 join club_slot s2 on s2.id = e2.slot_id where e2.child_id = $2 and s2.club_id = $3) where id = $1`,
            [r.enrolment_id, childId, r.club_id]);
        }
        continue;
      }
      const { number, ref2 } = await newInvoiceNumber(tx, entityId, term, rules);
      const inv = (await tx.query<{ id: number }>(
        `insert into invoice (entity_id, family_id, child_id, term_id, kind, number, issue_date, due_date, ref1, ref2, total)
         values ($1, $2, $3, $4, 'club', $5, $6, $7, $8, $9, $10) returning id`,
        [entityId, b.family_id, childId, termId, number, issueDate, addDays(issueDate, rules.otherInvoiceDays), b.code, ref2, lines.reduce((s, l) => s + l.net, 0)])).rows[0].id;
      for (const l of lines) {
        await tx.query(
          `insert into invoice_line (invoice_id, fee_item_id, kind, description, unit_price, proration_num, proration_den, gross, discount, net)
           values ($1, null, 'club', $2, $3, $4, $5, $6, 0, $6)`, [inv, l.description, l.unit, l.num, l.den, l.net]);
      }
      for (const r of b.rows) await tx.query('update club_enrolment set invoice_id = $2 where id = $1', [r.enrolment_id, inv]);
      for (const d of b.dropins) await tx.query('update club_dropin set invoice_id = $2 where id = $1', [d.id, inv]);
      await applyFamilyCredit(tx, entityId, b.family_id, inv, issueDate);
      issued++;
    }
    await log(tx, 'club_invoice_run', `term ${termId}`, `${issued} programme invoices`, entityId);
    return issued;
  });
}
