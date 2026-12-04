// Rostering: who works with each class for the year, recurring duties for a term, and cover for leave.

import { closedDates } from './calendar';
import { overlaps } from './club-rules';
import { log } from './collection';
import { getDb, type Queryable } from './db';
import { addDays } from './money';

export const ROLES = ['homeroom', 'co_teacher', 'assistant'] as const;
export const ROLE_LABEL: Record<string, string> = { homeroom: 'Homeroom teacher', co_teacher: 'Co-teacher', assistant: 'Assistant' };

export type Staffing = { classId: number; homeroom: number; co_teacher: number; assistant: number };

/** Save the year's class staffing in one go. A person can be homeroom teacher of one class only. */
export async function saveClassStaffing(entityId: number, yearId: number, rows: Staffing[]): Promise<string | null> {
  const homerooms = rows.map((r) => r.homeroom).filter(Boolean);
  if (new Set(homerooms).size !== homerooms.length) return 'Someone is set as homeroom teacher of two classes.';
  for (const r of rows) {
    const people = [r.homeroom, r.co_teacher, r.assistant].filter(Boolean);
    if (new Set(people).size !== people.length) return 'The same person has two roles in one class.';
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    const classes = (await tx.query<{ id: number }>('select id from class where entity_id = $1 and year_id = $2', [entityId, yearId])).rows.map((c) => c.id);
    const staff = new Set((await tx.query<{ id: number }>('select id from staff where entity_id = $1 and active', [entityId])).rows.map((s) => s.id));
    for (const r of rows) {
      if (!classes.includes(r.classId)) return 'A class does not belong to this school and year.';
      await tx.query('delete from staff_assignment where class_id = $1', [r.classId]);
      for (const role of ROLES) {
        if (!r[role]) continue;
        if (!staff.has(r[role])) return 'A staff member does not belong to this school.';
        await tx.query('insert into staff_assignment (entity_id, staff_id, class_id, role) values ($1, $2, $3, $4)', [entityId, r[role], r.classId, role]);
      }
      await tx.query('update class set homeroom_staff_id = $2 where id = $1', [r.classId, r.homeroom || null]);
    }
    await log(tx, 'roster_saved', `class staffing, year ${yearId}`, `${rows.length} classes`, entityId);
    return null;
  });
}

/** Carry last year's staffing forward, class for class by name. */
export async function copyStaffing(entityId: number, fromYearId: number, toYearId: number): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const r = await tx.query<{ class_id: number }>(
      `insert into staff_assignment (entity_id, staff_id, class_id, role)
       select a.entity_id, a.staff_id, n.id, a.role
         from staff_assignment a join class o on o.id = a.class_id and o.year_id = $2
         join class n on n.entity_id = o.entity_id and n.year_id = $3 and n.name = o.name
        where a.entity_id = $1 and not exists (select 1 from staff_assignment x where x.class_id = n.id)
       returning class_id`, [entityId, fromYearId, toYearId]);
    await tx.query(
      `update class c set homeroom_staff_id = a.staff_id from staff_assignment a where a.class_id = c.id and a.role = 'homeroom' and c.entity_id = $1 and c.year_id = $2`, [entityId, toYearId]);
    await log(tx, 'roster_copied', `year ${fromYearId} to ${toYearId}`, `${r.rows.length} assignments`, entityId);
    return r.rows.length;
  });
}

export async function addDuty(entityId: number, termId: number, name: string, start: string, end: string): Promise<string | null> {
  if (!name.trim()) return 'Name the duty.';
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || start >= end) return 'The end time must be after the start time, as HH:MM.';
  const db = await getDb();
  await db.query('insert into duty (entity_id, term_id, name, start_time, end_time) values ($1, $2, $3, $4, $5)', [entityId, termId, name.trim(), start, end]);
  return null;
}

/** Save the duty grid for a term: one person per duty per weekday. */
export async function saveDuties(entityId: number, termId: number, grid: { dutyId: number; weekday: number; staffId: number }[]): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const duties = new Set((await tx.query<{ id: number }>('select id from duty where entity_id = $1 and term_id = $2', [entityId, termId])).rows.map((d) => d.id));
    for (const g of grid) {
      if (!duties.has(g.dutyId) || g.weekday < 1 || g.weekday > 5) continue;
      await tx.query('delete from duty_assignment where duty_id = $1 and weekday = $2', [g.dutyId, g.weekday]);
      if (g.staffId) await tx.query('insert into duty_assignment (duty_id, weekday, staff_id) values ($1, $2, $3)', [g.dutyId, g.weekday, g.staffId]);
    }
    await log(tx, 'roster_saved', `duties, term ${termId}`, '', entityId);
  });
}

const DAY = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

/** Clashes worth a second look: one person on two duties at once, or on a duty while teaching a club. */
export async function rosterWarnings(tx: Queryable, entityId: number, termId: number): Promise<string[]> {
  const duties = (await tx.query<{ staff_id: number; staff: string; weekday: number; name: string; start_time: string; end_time: string }>(
    `select a.staff_id, s.name as staff, a.weekday, d.name, d.start_time, d.end_time
       from duty_assignment a join duty d on d.id = a.duty_id join staff s on s.id = a.staff_id where d.entity_id = $1 and d.term_id = $2`, [entityId, termId])).rows;
  const clubs = (await tx.query<{ staff_id: number; weekday: number; club: string; start_time: string; end_time: string }>(
    `select i.staff_id, sl.weekday, c.name as club, sl.start_time, sl.end_time
       from club_slot sl join instructor i on i.id = sl.instructor_id join club c on c.id = sl.club_id
      where sl.entity_id = $1 and sl.term_id = $2 and i.staff_id is not null`, [entityId, termId])).rows;
  const out: string[] = [];
  duties.forEach((a, i) => {
    for (const b of duties.slice(i + 1)) {
      if (a.staff_id === b.staff_id && a.weekday === b.weekday && overlaps(a.start_time, a.end_time, b.start_time, b.end_time)) {
        out.push(`${a.staff}, ${DAY[a.weekday]}: ${a.name} (${a.start_time}–${a.end_time}) overlaps ${b.name} (${b.start_time}–${b.end_time}).`);
      }
    }
    for (const c of clubs) {
      if (a.staff_id === c.staff_id && a.weekday === c.weekday && overlaps(a.start_time, a.end_time, c.start_time, c.end_time)) {
        out.push(`${a.staff}, ${DAY[a.weekday]}: ${a.name} (${a.start_time}–${a.end_time}) overlaps the ${c.club} club (${c.start_time}–${c.end_time}).`);
      }
    }
  });
  return out;
}

export type CoverRow = { class_id: number; class_name: string; date: string; teacher: string; leave: string; cover_staff_id: number | null; cover: string | null };

/** School days in a window when a class's homeroom teacher is on approved leave. */
export async function coverNeeded(tx: Queryable, entityId: number, yearId: number, from: string, to: string): Promise<CoverRow[]> {
  const leaves = (await tx.query<{ class_id: number; class_name: string; teacher: string; leave: string; start_date: string; end_date: string }>(
    `select cl.id as class_id, cl.name as class_name, s.name as teacher, t.name as leave, r.start_date, r.end_date
       from leave_request r join leave_type t on t.id = r.leave_type_id join staff s on s.id = r.staff_id
       join staff_assignment a on a.staff_id = s.id and a.role = 'homeroom' join class cl on cl.id = a.class_id and cl.year_id = $2
      where r.entity_id = $1 and r.status = 'approved' and r.start_date <= $4::date and r.end_date >= $3::date order by r.start_date, cl.name`, [entityId, yearId, from, to])).rows;
  const closed = await closedDates(tx, entityId, from, to);
  const covers = (await tx.query<{ class_id: number; cover_date: string; staff_id: number; name: string }>(
    `select c.class_id, c.cover_date, c.staff_id, s.name from class_cover c join staff s on s.id = c.staff_id where c.entity_id = $1 and c.cover_date between $2::date and $3::date`, [entityId, from, to])).rows;
  const out: CoverRow[] = [];
  for (const l of leaves) {
    for (let d = l.start_date > from ? l.start_date : from; d <= l.end_date && d <= to; d = addDays(d, 1)) {
      const day = new Date(d + 'T00:00:00Z').getUTCDay();
      if (day === 0 || day === 6 || closed.has(d)) continue;
      const c = covers.find((x) => x.class_id === l.class_id && x.cover_date === d);
      out.push({ class_id: l.class_id, class_name: l.class_name, date: d, teacher: l.teacher, leave: l.leave, cover_staff_id: c?.staff_id ?? null, cover: c?.name ?? null });
    }
  }
  return out;
}

/** Name who covers a class on a day. They can then take that class's register that day. */
export async function setCover(entityId: number, classId: number, date: string, staffId: number): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const cls = (await tx.query<{ name: string }>('select name from class where id = $1 and entity_id = $2', [classId, entityId])).rows[0];
    if (!cls) return 'Class not found.';
    await tx.query('delete from class_cover where class_id = $1 and cover_date = $2', [classId, date]);
    if (!staffId) return null;
    const s = (await tx.query<{ name: string }>('select name from staff where id = $1 and entity_id = $2 and active', [staffId, entityId])).rows[0];
    if (!s) return 'Staff member not found.';
    const away = (await tx.query<{ n: number }>(
      "select count(*) as n from leave_request where staff_id = $1 and status = 'approved' and $2::date between start_date and end_date", [staffId, date])).rows[0].n;
    if (away) return `${s.name} is on leave that day too.`;
    await tx.query('insert into class_cover (entity_id, class_id, cover_date, staff_id) values ($1, $2, $3, $4)', [entityId, classId, date, staffId]);
    await log(tx, 'cover_set', `${cls.name} on ${date}`, s.name, entityId);
    return null;
  });
}
