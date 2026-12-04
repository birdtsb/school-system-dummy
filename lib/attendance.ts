// Daily attendance: the class register for children, and clock-in for staff.

import { closureOn } from './calendar';
import { getDb, type Queryable } from './db';
import { rulesFor } from './settings';

export const STUDENT_STATUS = ['present', 'late', 'absent', 'leave'] as const;

export function isWeekend(date: string): boolean {
  const d = new Date(date + 'T00:00:00Z').getUTCDay();
  return d === 0 || d === 6;
}

export type RegisterRow = { child_id: number; code: string; name: string; nickname: string | null; status: string | null; note: string | null; has_medical: boolean };

/** The children who belong to a class on a date, with whatever has been marked so far. */
export async function classRegister(tx: Queryable, classId: number, date: string): Promise<RegisterRow[]> {
  return (await tx.query<RegisterRow>(
    `select c.id as child_id, c.code, c.name, c.nickname, a.status, a.note, c.medical_notes is not null as has_medical
       from enrolment e
       join child c on c.id = e.child_id
       left join student_attendance a on a.child_id = c.id and a.att_date = $2::date
      where e.class_id = $1 and e.start_date <= $2::date
        and (e.status = 'active' or (e.end_date is not null and e.end_date >= $2::date))
      order by c.name`, [classId, date])).rows;
}

/** Save a class register. Can be saved again the same day to correct it. */
export async function saveRollCall(entityId: number, classId: number, date: string, marks: Record<number, { status: string; note: string }>, by: string, now: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'A date is required.';
  if (isWeekend(date)) return 'There is no school on a weekend.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const cls = (await tx.query<{ id: number }>('select id from class where id = $1 and entity_id = $2', [classId, entityId])).rows[0];
    if (!cls) return 'Class not found.';
    const closed = await closureOn(tx, entityId, date);
    if (closed) return `The school is closed that day: ${closed}.`;
    const register = await classRegister(tx, classId, date);
    if (register.length === 0) return 'No children are enrolled in this class on that date.';
    for (const r of register) {
      const m = marks[r.child_id];
      const status = m && (STUDENT_STATUS as readonly string[]).includes(m.status) ? m.status : 'absent';
      await tx.query(
        `insert into student_attendance (child_id, att_date, entity_id, class_id, status, note) values ($1, $2, $3, $4, $5, $6)
         on conflict (child_id, att_date) do update set status = excluded.status, note = excluded.note, class_id = excluded.class_id`,
        [r.child_id, date, entityId, classId, status, m?.note?.trim() || null]);
    }
    await tx.query(
      `insert into roll_call (class_id, att_date, submitted_by, submitted_at) values ($1, $2, $3, $4)
       on conflict (class_id, att_date) do update set submitted_by = excluded.submitted_by, submitted_at = excluded.submitted_at`, [classId, date, by, now]);
    return null;
  });
}

/** Dummy only: fill in every register not yet taken for a date. */
export async function simulateRollCall(entityId: number, yearId: number, date: string, now: string): Promise<number> {
  if (isWeekend(date)) return 0;
  const db = await getDb();
  if (await closureOn(db, entityId, date)) return 0;
  const classes = (await db.query<{ id: number; teacher: string | null }>(
    `select cl.id, st.name as teacher from class cl left join staff st on st.id = cl.homeroom_staff_id
      where cl.entity_id = $1 and cl.year_id = $2
        and not exists (select 1 from roll_call r where r.class_id = cl.id and r.att_date = $3::date)`, [entityId, yearId, date])).rows;
  let done = 0;
  for (const c of classes) {
    const marks: Record<number, { status: string; note: string }> = {};
    for (const r of await classRegister(db, c.id, date)) {
      const x = Math.random();
      marks[r.child_id] = { status: x < 0.9 ? 'present' : x < 0.94 ? 'late' : x < 0.985 ? 'absent' : 'leave', note: '' };
    }
    if (Object.keys(marks).length === 0) continue;
    await saveRollCall(entityId, c.id, date, marks, `${c.teacher ?? 'Teacher'} (simulated)`, now);
    done++;
  }
  return done;
}

// ------------------------------------------------------------------------ staff

export type StaffDay = { id: number; code: string; name: string; position: string; kind: string; check_in: string | null; check_out: string | null; state: 'present' | 'late' | 'absent' | 'leave' | 'not in'; leave: string | null };

/** Everyone's status for a day: on approved leave, clocked in (on time or late), marked absent, or not yet in. */
export async function staffDay(tx: Queryable, entityId: number, date: string): Promise<StaffDay[]> {
  return (await tx.query<StaffDay>(
    `select s.id, s.code, s.name, s.position, s.kind, a.check_in, a.check_out,
            lv.name as leave,
            case when lv.name is not null then 'leave' when a.status is not null then a.status else 'not in' end as state
       from staff s
       left join staff_attendance a on a.staff_id = s.id and a.work_date = $2::date
       left join lateral (
         select t.name from leave_request r join leave_type t on t.id = r.leave_type_id
          where r.staff_id = s.id and r.status = 'approved' and $2::date between r.start_date and r.end_date limit 1) lv on true
      where s.entity_id = $1 and s.active order by s.kind desc, s.name`, [entityId, date])).rows;
}

export async function clock(entityId: number, staffId: number, date: string, time: string, direction: 'in' | 'out'): Promise<string | null> {
  if (isWeekend(date)) return 'There is no school on a weekend.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const s = (await tx.query<{ id: number }>('select id from staff where id = $1 and entity_id = $2 and active', [staffId, entityId])).rows[0];
    if (!s) return 'Staff record not found.';
    const row = (await tx.query<{ check_in: string | null; check_out: string | null }>(
      'select check_in, check_out from staff_attendance where staff_id = $1 and work_date = $2', [staffId, date])).rows[0];
    if (direction === 'in') {
      if (row?.check_in) return `Already clocked in at ${row.check_in}.`;
      const lateAfter = (await rulesFor(tx, entityId)).lateAfter;
      await tx.query(
        `insert into staff_attendance (staff_id, work_date, check_in, status) values ($1, $2, $3, $4)
         on conflict (staff_id, work_date) do update set check_in = excluded.check_in, status = excluded.status`,
        [staffId, date, time, time > lateAfter ? 'late' : 'present']);
    } else {
      if (!row?.check_in) return 'Clock in first.';
      await tx.query('update staff_attendance set check_out = $3 where staff_id = $1 and work_date = $2', [staffId, date, time]);
    }
    return null;
  });
}

/** Dummy only: clock in every staff member who has not clocked in and is not on leave. */
export async function simulateStaffDay(entityId: number, date: string): Promise<number> {
  if (isWeekend(date)) return 0;
  const db = await getDb();
  if (await closureOn(db, entityId, date)) return 0;
  let n = 0;
  for (const s of await staffDay(db, entityId, date)) {
    if (s.state !== 'not in') continue;
    const x = Math.random();
    if (x < 0.04) {
      await db.query("insert into staff_attendance (staff_id, work_date, status) values ($1, $2, 'absent') on conflict do nothing", [s.id, date]);
    } else {
      const minute = x < 0.14 ? 2 + Math.floor(Math.random() * 25) : -(5 + Math.floor(Math.random() * 40));
      const t = 8 * 60 + minute;
      await clock(entityId, s.id, date, `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, 'in');
    }
    n++;
  }
  return n;
}
