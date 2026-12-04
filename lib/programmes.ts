// Setting up and changing programmes: the wizard that turns conditions into slots, later
// changes to a slot or a single session, bookings across several days, drop-in days, and
// children who attend programmes without being students.

import { closureOn } from './calendar';
import { createSessions, enrolTx, FEE_BASIS, insertSlot, KINDS, slotById, slotConflict, SLOT_SQL, type DateRange, type Slot } from './clubs';
import { WEEKDAYS } from './club-rules';
import { log } from './collection';
import { getDb, type Queryable } from './db';
import { fmt } from './money';

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

class Refused extends Error {}

export type ProgrammeInput = {
  name: string; kind: string; description: string; levelIds: number[]; openToExternal: boolean;
  feeBasis: string; fee: number; // per slot per term, per day, or for the whole programme, by feeBasis
  dropInRate: number; // a single day for a child who is not a member; 0 means no drop-ins
  termId: number; startDate: string; endDate: string; // own dates, needed for holiday programmes
  weekdays: number[]; startTime: string; endTime: string; room: string; instructorId: number; capacity: number;
};

function checkConditions(a: Pick<ProgrammeInput, 'name' | 'kind' | 'levelIds' | 'openToExternal' | 'feeBasis' | 'fee' | 'dropInRate'>): string | null {
  if (!a.name.trim()) return 'The programme needs a name.';
  if (!(a.kind in KINDS)) return 'Choose what kind of programme this is.';
  if (a.levelIds.length === 0 && !a.openToExternal) return 'Tick at least one level, or open it to children who are not students.';
  if (!(a.feeBasis in FEE_BASIS)) return 'Choose how the fee is charged.';
  if (!(a.fee >= 0)) return 'Enter the fee.';
  if (!(a.dropInRate >= 0)) return 'The drop-in rate cannot be negative.';
  return null;
}

/**
 * Set up a programme from its conditions and create its slots in one go: one slot for each
 * weekday chosen, with every dated session. A double-booked room or instructor does not stop it;
 * the clash comes back as a warning so the day or time can be changed afterwards.
 */
export async function createProgramme(entityId: number, a: ProgrammeInput): Promise<{ clubId?: number; error?: string; warnings: string[] }> {
  const problem = checkConditions(a);
  if (problem) return { error: problem, warnings: [] };
  const holiday = a.kind === 'holiday_care' || a.kind === 'camp';
  if (holiday && (!isDate(a.startDate) || !isDate(a.endDate))) return { error: 'A holiday programme needs its first and last day.', warnings: [] };
  if (a.startDate && a.endDate && a.endDate < a.startDate) return { error: 'The last day is before the first day.', warnings: [] };
  const days = [...new Set(a.weekdays)].filter((d) => d >= 1 && d <= 5).sort();
  if (days.length === 0) return { error: 'Tick at least one day of the week.', warnings: [] };
  if (!isTime(a.startTime) || !isTime(a.endTime) || a.startTime >= a.endTime) return { error: 'The end time must be after the start time, as HH:MM.', warnings: [] };
  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const levels = (await tx.query<{ id: number; sort: number }>('select id, sort from level where id = any($1::int[]) order by sort', [a.levelIds])).rows;
      const dup = (await tx.query<{ n: number }>('select count(*) as n from club where entity_id = $1 and lower(name) = lower($2) and active', [entityId, a.name.trim()])).rows[0].n;
      if (dup) throw new Refused('There is already a programme with that name. Add days to it instead, or use a different name.');
      const clubId = (await tx.query<{ id: number }>(
        `insert into club (entity_id, name, description, min_level, max_level, kind, level_ids, open_to_external, fee_basis, day_rate, programme_fee, start_date, end_date)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
        [entityId, a.name.trim(), a.description.trim() || null, levels[0]?.sort ?? 0, levels[levels.length - 1]?.sort ?? 0, a.kind, levels.map((l) => l.id), a.openToExternal,
          a.feeBasis, a.feeBasis === 'day' ? a.fee : a.dropInRate || null, a.feeBasis === 'programme' ? a.fee : null,
          holiday ? a.startDate : null, holiday ? a.endDate : null])).rows[0].id;
      const warnings: string[] = [];
      for (const weekday of days) {
        const r = await insertSlot(tx, entityId, {
          clubId, termId: a.termId, weekday, startTime: a.startTime, endTime: a.endTime, room: a.room, instructorId: a.instructorId, capacity: a.capacity,
          feePerTerm: a.feeBasis === 'slot_term' ? a.fee : 0, startDate: holiday ? a.startDate : null, endDate: holiday ? a.endDate : null,
        }, true);
        if (r.error) throw new Refused(r.error);
        if (r.warning) warnings.push(`${WEEKDAYS[weekday]}: ${r.warning}`);
      }
      await log(tx, 'programme_created', a.name.trim(), `${KINDS[a.kind]}, ${days.length} ${days.length === 1 ? 'day' : 'days'} a week`, entityId);
      return { clubId, warnings };
    });
  } catch (e) {
    if (e instanceof Refused) return { error: e.message, warnings: [] };
    throw e;
  }
}

export type ConditionsInput = { name: string; description: string; levelIds: number[]; openToExternal: boolean; fee: number; dropInRate: number; active: boolean };

/** Change who may join and what it costs. Children already enrolled stay; invoices already issued do not change. */
export async function saveConditions(entityId: number, clubId: number, a: ConditionsInput): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const club = (await tx.query<{ kind: string; fee_basis: string }>('select kind, fee_basis from club where id = $1 and entity_id = $2', [clubId, entityId])).rows[0];
    if (!club) return 'Programme not found.';
    const problem = checkConditions({ ...a, kind: club.kind, feeBasis: club.fee_basis });
    if (problem) return problem;
    const levels = (await tx.query<{ id: number; sort: number }>('select id, sort from level where id = any($1::int[]) order by sort', [a.levelIds])).rows;
    await tx.query(
      `update club set name = $2, description = $3, level_ids = $4, min_level = $5, max_level = $6, open_to_external = $7, day_rate = $8, programme_fee = $9, active = $10 where id = $1`,
      [clubId, a.name.trim(), a.description.trim() || null, levels.map((l) => l.id), levels[0]?.sort ?? 0, levels[levels.length - 1]?.sort ?? 0, a.openToExternal,
        club.fee_basis === 'day' ? a.fee : a.dropInRate || null, club.fee_basis === 'programme' ? a.fee : null, a.active]);
    await log(tx, 'programme_conditions_saved', a.name.trim(), '', entityId);
    return null;
  });
}

export type SlotChange = { weekday: number; startTime: string; endTime: string; room: string; instructorId: number; capacity: number; feePerTerm: number };

/**
 * Change a slot's day, time, room, instructor, size or fee. A change of day moves the sessions
 * still to be held from the given date; sessions already held, or with attendance, stay as they are.
 * Returns a warning when the new day or time double-books a room or an instructor.
 */
export async function updateSlot(entityId: number, slotId: number, a: SlotChange, fromDate: string): Promise<{ error?: string; warning?: string; moved?: number }> {
  if (!(a.weekday >= 1 && a.weekday <= 5)) return { error: 'Choose a weekday.' };
  if (!isTime(a.startTime) || !isTime(a.endTime) || a.startTime >= a.endTime) return { error: 'The end time must be after the start time, as HH:MM.' };
  if (!a.room.trim()) return { error: 'A room is required.' };
  if (!(a.capacity > 0)) return { error: 'The number of children per slot must be at least 1.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const slot = await slotById(tx, entityId, slotId);
    if (!slot) return { error: 'Slot not found.' };
    const inst = (await tx.query<{ id: number }>('select id from instructor where id = $1 and entity_id = $2', [a.instructorId, entityId])).rows[0];
    if (!inst) return { error: 'Choose who runs it.' };
    if (a.capacity < slot.enrolled) return { error: `${slot.enrolled} children are enrolled, so the slot cannot shrink to ${a.capacity}.` };
    const warning = await slotConflict(tx, entityId, { termId: slot.term_id, weekday: a.weekday, startTime: a.startTime, endTime: a.endTime, room: a.room, instructorId: a.instructorId, from: slot.from_date, to: slot.to_date }, slot.id);
    await tx.query('update club_slot set weekday = $2, start_time = $3, end_time = $4, room = $5, instructor_id = $6, capacity = $7, fee_per_term = $8 where id = $1',
      [slotId, a.weekday, a.startTime, a.endTime, a.room.trim(), a.instructorId, a.capacity, a.feePerTerm]);
    let moved = 0;
    const from = fromDate > slot.from_date ? fromDate : slot.from_date;
    if (a.weekday !== slot.weekday) {
      // Only sessions nobody has acted on are moved.
      await tx.query(
        `delete from club_session x where x.slot_id = $1 and x.status = 'scheduled' and x.session_date >= $2::date
            and not exists (select 1 from club_attendance a where a.session_id = x.id)
            and not exists (select 1 from club_makeup m where m.from_session_id = x.id or m.to_session_id = x.id)
            and not exists (select 1 from club_dropin d where d.session_id = x.id)`, [slotId, from]);
      moved = await createSessions(tx, entityId, slotId, a.weekday, from, slot.to_date, a.instructorId);
    }
    if (a.instructorId !== slot.instructor_id) {
      await tx.query("update club_session set instructor_id = $2 where slot_id = $1 and status = 'scheduled' and session_date >= $3::date", [slotId, a.instructorId, from]);
    }
    await log(tx, 'club_slot_changed', `${slot.club_name} slot ${slotId}`, `${WEEKDAYS[a.weekday]} ${a.startTime}–${a.endTime}, ${a.room.trim()}${moved ? `, ${moved} sessions rescheduled` : ''}`, entityId);
    return { warning: warning ?? undefined, moved };
  });
}

/** Move one session to another date, for a clash with a holiday or an event. */
export async function moveSession(entityId: number, sessionId: number, newDate: string, reason: string): Promise<string | null> {
  if (!isDate(newDate)) return 'Choose the new date.';
  if (!reason.trim()) return 'Say why the session is moving.';
  const day = new Date(`${newDate}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6) return 'Choose a weekday.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const s = (await tx.query<{ slot_id: number; status: string; session_date: string; club: string }>(
      `select x.slot_id, x.status, x.session_date, c.name as club from club_session x join club_slot sl on sl.id = x.slot_id join club c on c.id = sl.club_id
        where x.id = $1 and x.entity_id = $2`, [sessionId, entityId])).rows[0];
    if (!s) return 'Session not found.';
    if (s.status === 'held') return 'A session that has been held cannot be moved.';
    if (newDate === s.session_date) return 'That is the date it already has.';
    const closed = await closureOn(tx, entityId, newDate);
    if (closed) return `The school is closed on ${newDate}: ${closed}.`;
    const taken = (await tx.query<{ n: number }>('select count(*) as n from club_session where slot_id = $1 and session_date = $2::date', [s.slot_id, newDate])).rows[0].n;
    if (taken) return 'This slot already has a session on that date.';
    await tx.query("update club_session set session_date = $2, status = 'scheduled', note = $3 where id = $1", [sessionId, newDate, `Moved from ${s.session_date}: ${reason.trim()}`]);
    await log(tx, 'club_session_moved', `${s.club} session ${sessionId}`, `${s.session_date} to ${newDate}: ${reason.trim()}`, entityId);
    return null;
  });
}

/** One paid day for a child who is not a regular member of the slot. It is invoiced with the next programme run. */
export async function addDropIn(entityId: number, sessionId: number, childId: number, by: string, now: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const s = (await tx.query<{ slot_id: number; status: string; session_date: string }>(
      'select slot_id, status, session_date from club_session where id = $1 and entity_id = $2', [sessionId, entityId])).rows[0];
    if (!s) return 'Session not found.';
    if (s.status === 'cancelled') return 'That session is cancelled.';
    const slot = (await slotById(tx, entityId, s.slot_id))!;
    if (!slot.day_rate) return `${slot.club_name} has no drop-in rate. Set one in its conditions first.`;
    const child = (await tx.query<{ name: string; external: boolean; level_id: number | null }>(
      `select c.name, c.external, cy.level_id from child c left join child_year cy on cy.child_id = c.id and cy.year_id = $3 and cy.status = 'active'
        where c.id = $1 and c.entity_id = $2`, [childId, entityId, slot.year_id])).rows[0];
    if (!child) return 'Choose a child.';
    if (child.external ? !slot.open_to_external : !(slot.level_ids ?? []).includes(child.level_id ?? -1)) return `${child.name} is not eligible for ${slot.club_name}.`;
    const there = (await tx.query<{ n: number }>(
      `select (select count(*) from club_enrolment e where e.slot_id = $1 and e.child_id = $2 and e.status = 'enrolled' and e.start_date <= $3::date and (e.end_date is null or e.end_date >= $3::date))
            + (select count(*) from club_dropin d where d.session_id = $4 and d.child_id = $2) as n`, [slot.id, childId, s.session_date, sessionId])).rows[0].n;
    if (there) return `${child.name} is already expected at this session.`;
    const expected = (await tx.query<{ n: number }>(
      `select (select count(*) from club_enrolment e where e.slot_id = $1 and e.status = 'enrolled' and e.start_date <= $2::date and (e.end_date is null or e.end_date >= $2::date))
            + (select count(*) from club_dropin d where d.session_id = $3) + (select count(*) from club_makeup m where m.to_session_id = $3) as n`, [slot.id, s.session_date, sessionId])).rows[0].n;
    if (expected >= slot.capacity) return `That session is full (${slot.capacity} children).`;
    await tx.query('insert into club_dropin (entity_id, session_id, child_id, fee, created_by, created_at) values ($1, $2, $3, $4, $5, $6)', [entityId, sessionId, childId, slot.day_rate, by, now]);
    await log(tx, 'club_dropin', child.name, `${slot.club_name} on ${s.session_date}, THB ${fmt(slot.day_rate)}`, entityId);
    return null;
  });
}

/**
 * Book a child into a programme on several days of the week at once. All the days are booked, or none.
 * For a programme charged by the day the booking is for a range of dates.
 */
export async function bookProgramme(
  entityId: number, clubId: number, childId: number, termId: number, weekdays: number[], range: DateRange | null, today: string, now: string,
): Promise<{ error?: string; booked?: number; waitlisted?: number }> {
  const db = await getDb();
  try {
    return await db.transaction(async (tx) => {
      const club = (await tx.query<{ fee_basis: string; name: string }>('select fee_basis, name from club where id = $1 and entity_id = $2 and active', [clubId, entityId])).rows[0];
      if (!club) throw new Refused('Programme not found.');
      const slots = (await tx.query<Slot>(`${SLOT_SQL} where s.club_id = $1 and s.entity_id = $2 and s.term_id = $3 order by s.weekday, s.start_time`, [clubId, entityId, termId])).rows;
      const wanted = slots.filter((s) => weekdays.length === 0 || weekdays.includes(s.weekday));
      if (wanted.length === 0) throw new Refused(`${club.name} does not run on those days in this term.`);
      if (club.fee_basis === 'day') {
        if (!range || !isDate(range.from) || !isDate(range.to)) throw new Refused('Choose the first and last day of the booking.');
        if (range.to < range.from) throw new Refused('The last day is before the first day.');
      }
      let booked = 0;
      let waitlisted = 0;
      for (const slot of wanted) {
        const r = await enrolTx(tx, entityId, childId, slot, today, now, club.fee_basis === 'day' ? range : null);
        if (r.error) throw new Refused(`${WEEKDAYS[slot.weekday]}: ${r.error}`);
        if (r.status === 'waitlisted') waitlisted++; else booked++;
      }
      return { booked, waitlisted };
    });
  } catch (e) {
    if (e instanceof Refused) return { error: e.message };
    throw e;
  }
}

export type ExternalChildInput = { name: string; nickname: string; dob: string; guardianName: string; guardianPhone: string; relationship: string; medicalNotes: string };

/** Register a child who attends programmes only: holiday daycare or a camp. They get a family and a payer code, but no class place. */
export async function addExternalChild(entityId: number, a: ExternalChildInput): Promise<{ childId?: number; error?: string }> {
  if (!a.name.trim()) return { error: 'The child needs a name.' };
  if (!isDate(a.dob)) return { error: 'Enter the date of birth.' };
  if (!a.guardianName.trim() || !a.guardianPhone.trim()) return { error: 'A parent or guardian and a phone number are required.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const next = (await tx.query<{ n: number }>("select coalesce(max(substring(code from '[0-9]+$')::int), 0) + 1 as n from family where entity_id = $1", [entityId])).rows[0].n;
    const surname = a.name.trim().split(/\s+/).slice(-1)[0];
    const familyId = (await tx.query<{ id: number }>('insert into family (entity_id, code, name) values ($1, $2, $3) returning id',
      [entityId, `F-${entity.code}-${String(next).padStart(3, '0')}`, `${surname} family`])).rows[0].id;
    await tx.query('insert into guardian (entity_id, family_id, name, phone, relationship) values ($1, $2, $3, $4, $5)',
      [entityId, familyId, a.guardianName.trim(), a.guardianPhone.trim(), a.relationship.trim() || 'Parent']);
    const code = (await tx.query<{ n: number }>('select coalesce(max(code::int), $2::int) + 1 as n from child where entity_id = $1', [entityId, entityId * 10000])).rows[0].n;
    const childId = (await tx.query<{ id: number }>(
      `insert into child (entity_id, family_id, code, name, nickname, dob, subsidy_eligible, is_new, sibling_rank, medical_notes, external)
       values ($1, $2, $3, $4, $5, $6, false, false, 1, $7, true) returning id`,
      [entityId, familyId, String(code), a.name.trim(), a.nickname.trim() || null, a.dob, a.medicalNotes.trim() || null])).rows[0].id;
    await log(tx, 'external_child_added', a.name.trim(), 'programmes only, not a student', entityId);
    return { childId };
  });
}

/** Every pair of slots in a term's programmes that double-books a room or an instructor. */
export async function programmeClashes(tx: Queryable, entityId: number, termId: number): Promise<{ slotId: number; text: string }[]> {
  const slots = (await tx.query<{ id: number; club: string; weekday: number; start_time: string; end_time: string; room: string; instructor_id: number; from_date: string; to_date: string }>(
    `select s.id, c.name as club, s.weekday, s.start_time, s.end_time, s.room, s.instructor_id,
            coalesce(s.start_date, t.start_date) as from_date, coalesce(s.end_date, t.end_date) as to_date
       from club_slot s join club c on c.id = s.club_id join term t on t.id = s.term_id
      where s.entity_id = $1 and s.term_id = $2 and c.active order by s.weekday, s.start_time, s.id`, [entityId, termId])).rows;
  const out: { slotId: number; text: string }[] = [];
  for (const s of slots) {
    const text = await slotConflict(tx, entityId, { termId, weekday: s.weekday, startTime: s.start_time, endTime: s.end_time, room: s.room, instructorId: s.instructor_id, from: s.from_date, to: s.to_date }, s.id);
    if (text) out.push({ slotId: s.id, text: `${s.club}, ${WEEKDAYS[s.weekday]} ${s.start_time}: ${text}` });
  }
  return out;
}
