// The school calendar: what each person should see, and which days the school is closed.

import type { User } from './auth';
import { log } from './collection';
import { getDb, type Queryable } from './db';
import { addDays } from './money';

export type CalEvent = {
  id: number | null; title: string; detail: string | null; start_date: string; end_date: string; start_time: string | null;
  kind: 'holiday' | 'event' | 'meeting' | 'deadline' | 'term' | 'fees'; audience: string; who: string; closes_school: boolean;
};

export const KIND_LABEL: Record<string, string> = { holiday: 'Holiday', event: 'Event', meeting: 'Meeting', deadline: 'Deadline', term: 'Term', fees: 'Fees' };

/** Dates between two days on which the whole school is closed. Weekends are handled separately. */
export async function closedDates(tx: Queryable, entityId: number, from: string, to: string): Promise<Set<string>> {
  const rows = (await tx.query<{ start_date: string; end_date: string }>(
    `select start_date, end_date from calendar_event
      where entity_id = $1 and closes_school and audience = 'school' and start_date <= $3::date and end_date >= $2::date`, [entityId, from, to])).rows;
  const out = new Set<string>();
  for (const r of rows) for (let d = r.start_date; d <= r.end_date; d = addDays(d, 1)) if (d >= from && d <= to) out.add(d);
  return out;
}

export async function closureOn(tx: Queryable, entityId: number, date: string): Promise<string | null> {
  return (await tx.query<{ title: string }>(
    `select title from calendar_event where entity_id = $1 and closes_school and audience = 'school' and $2::date between start_date and end_date limit 1`, [entityId, date])).rows[0]?.title ?? null;
}

/**
 * Events a person should see in a date range. Office staff see everything in their school;
 * a teacher sees school-wide, staff and their own classes; a parent sees school-wide and
 * their own children's level and class, plus their own payment dates.
 */
export async function eventsFor(tx: Queryable, user: User, entityId: number, yearId: number, from: string, to: string): Promise<CalEvent[]> {
  let levels: number[] | null = null;
  let classes: number[] | null = null;
  if (user.role === 'parent') {
    const rows = (await tx.query<{ level_id: number; class_id: number }>(
      `select cy.level_id, cy.class_id from child c join child_year cy on cy.child_id = c.id and cy.year_id = $2 and cy.status = 'active' where c.family_id = $1`, [user.family_id, yearId])).rows;
    levels = rows.map((r) => r.level_id); classes = rows.map((r) => r.class_id);
  } else if (user.role === 'teacher') {
    const rows = (await tx.query<{ level_id: number; class_id: number }>(
      `select cl.level_id, cl.id as class_id from staff_assignment a join class cl on cl.id = a.class_id where a.staff_id = $1 and cl.year_id = $2`, [user.staff_id, yearId])).rows;
    levels = rows.map((r) => r.level_id); classes = rows.map((r) => r.class_id);
  }
  const stored = (await tx.query<CalEvent & { level_id: number | null; class_id: number | null }>(
    `select e.id, e.title, e.detail, e.start_date, e.end_date, e.start_time, e.kind, e.audience, e.closes_school, e.level_id, e.class_id,
            case e.audience when 'school' then 'Whole school' when 'staff' then 'Staff only'
                 when 'level' then (select name from level where id = e.level_id) else (select name from class where id = e.class_id) end as who
       from calendar_event e where e.entity_id = $1 and e.start_date <= $3::date and e.end_date >= $2::date order by e.start_date, e.start_time nulls first, e.id`,
    [entityId, from, to])).rows.filter((e) => {
    if (levels === null) return true; // office staff and leaders
    if (e.audience === 'school') return true;
    if (e.audience === 'staff') return user.role === 'teacher';
    if (e.audience === 'level') return levels.includes(e.level_id ?? -1);
    return classes!.includes(e.class_id ?? -1);
  });

  // Dates the system already knows: terms and when fees fall due.
  const system: CalEvent[] = [];
  const terms = (await tx.query<{ name: string; start_date: string; end_date: string; due_date: string }>(
    'select name, start_date, end_date, due_date from term where year_id = $1 order by seq', [yearId])).rows;
  const sys = (date: string, title: string, kind: CalEvent['kind'], who = 'Whole school') => {
    if (date >= from && date <= to) system.push({ id: null, title, detail: null, start_date: date, end_date: date, start_time: null, kind, audience: 'school', who, closes_school: false });
  };
  for (const t of terms) { sys(t.start_date, `${t.name} begins`, 'term'); sys(t.end_date, `${t.name} ends`, 'term'); sys(t.due_date, `${t.name} fees due`, 'fees'); }
  if (user.role === 'parent') {
    const dues = (await tx.query<{ number: string; due_date: string; part: string | null }>(
      `select i.number, s.due_date, 'instalment ' || s.seq as part
         from instalment s join instalment_plan p on p.id = s.plan_id and p.status = 'active' join invoice i on i.id = p.invoice_id where i.family_id = $1
       union all
       select i.number, i.due_date, null from invoice i
        where i.family_id = $1 and i.kind <> 'term' and i.total > invoice_paid(i.id)
          and not exists (select 1 from instalment_plan p where p.invoice_id = i.id and p.status = 'active')`, [user.family_id])).rows;
    for (const d of dues) sys(d.due_date, `Payment due: ${d.number}${d.part ? `, ${d.part}` : ''}`, 'fees', 'Your family');
  }
  return [...stored, ...system].sort((a, b) => a.start_date.localeCompare(b.start_date));
}

export type EventInput = {
  title: string; detail: string; startDate: string; endDate: string; startTime: string; kind: string; audience: string;
  levelId: number | null; classId: number | null; closesSchool: boolean;
};

/** Add an event. A whole-school closure also cancels the club sessions that fall on it. */
export async function createEvent(entityId: number, a: EventInput, by: string): Promise<string | null> {
  if (!a.title.trim()) return 'A title is required.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.startDate)) return 'A date is required.';
  const end = /^\d{4}-\d{2}-\d{2}$/.test(a.endDate) ? a.endDate : a.startDate;
  if (end < a.startDate) return 'The last day is before the first day.';
  if (!['holiday', 'event', 'meeting', 'deadline'].includes(a.kind)) return 'Choose a type.';
  if (!['school', 'level', 'class', 'staff'].includes(a.audience)) return 'Choose who it is for.';
  if (a.audience === 'level' && !a.levelId) return 'Choose the level.';
  if (a.audience === 'class' && !a.classId) return 'Choose the class.';
  if (a.closesSchool && a.audience !== 'school') return 'Only a whole-school event can close the school.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.query(
      `insert into calendar_event (entity_id, title, detail, start_date, end_date, start_time, kind, audience, level_id, class_id, closes_school, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [entityId, a.title.trim(), a.detail.trim() || null, a.startDate, end, /^\d{2}:\d{2}$/.test(a.startTime) ? a.startTime : null, a.kind, a.audience,
        a.audience === 'level' ? a.levelId : null, a.audience === 'class' ? a.classId : null, a.closesSchool, by]);
    let cancelled = 0;
    if (a.closesSchool) {
      cancelled = (await tx.query<{ id: number }>(
        `update club_session set status = 'cancelled', note = $4 where entity_id = $1 and status = 'scheduled' and session_date between $2::date and $3::date returning id`,
        [entityId, a.startDate, end, `School closed: ${a.title.trim()}`])).rows.length;
    }
    await log(tx, 'calendar_event_added', a.title.trim(), `${a.startDate}${end !== a.startDate ? ` to ${end}` : ''}${cancelled ? `, ${cancelled} club sessions cancelled` : ''}`, entityId);
    return null;
  });
}

export async function deleteEvent(entityId: number, eventId: number): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const r = await tx.query<{ title: string }>('delete from calendar_event where id = $1 and entity_id = $2 returning title', [eventId, entityId]);
    if (r.rows[0]) await log(tx, 'calendar_event_removed', r.rows[0].title, '', entityId);
  });
}
