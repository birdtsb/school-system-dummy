// Finer access rules than "which app": which class, which session, which child.

import { canSeeEntity, type User } from './auth';
import { q } from './db';

/** Leaders, admin and finance can open any club session in their school; a teacher or instructor only their own. */
export async function canTeachSession(user: User, sessionId: number): Promise<boolean> {
  const s = (await q<{ entity_id: number; slot_instructor: number; session_instructor: number; staff_id: number | null }>(
    `select x.entity_id, sl.instructor_id as slot_instructor, x.instructor_id as session_instructor, i.staff_id
       from club_session x join club_slot sl on sl.id = x.slot_id join instructor i on i.id = sl.instructor_id where x.id = $1`, [sessionId]))[0];
  if (!s || !canSeeEntity(user, s.entity_id)) return false;
  if (user.role === 'instructor') return [s.slot_instructor, s.session_instructor].includes(user.instructor_id ?? -1);
  if (user.role === 'teacher') return s.staff_id !== null && s.staff_id === user.staff_id;
  return true;
}

/**
 * The classes a user may take the register for: every class for leaders and admin; for a teacher,
 * the classes they are rostered to (in any role) and any class they cover on that date.
 */
export async function rollCallClasses(user: User, entityId: number, yearId: number, date: string | null = null): Promise<{ id: number; name: string; teacher: string | null; covering: boolean }[]> {
  const rows = await q<{ id: number; name: string; teacher: string | null; mine: boolean; covering: boolean }>(
    `select cl.id, cl.name, st.name as teacher,
            exists (select 1 from staff_assignment a where a.class_id = cl.id and a.staff_id = $3) as mine,
            exists (select 1 from class_cover c where c.class_id = cl.id and c.staff_id = $3 and c.cover_date = $4::date) as covering
       from class cl left join staff st on st.id = cl.homeroom_staff_id
      where cl.entity_id = $1 and cl.year_id = $2 order by cl.level_id, cl.name`, [entityId, yearId, user.staff_id ?? -1, date]);
  return user.role === 'teacher' ? rows.filter((r) => r.mine || r.covering) : rows;
}

/** A teacher sees only children in their own homeroom class; a parent only their own family. */
export async function canSeeChild(user: User, childId: number): Promise<boolean> {
  const c = (await q<{ entity_id: number; family_id: number }>('select entity_id, family_id from child where id = $1', [childId]))[0];
  if (!c || !canSeeEntity(user, c.entity_id)) return false;
  if (user.role === 'parent') return c.family_id === user.family_id;
  if (user.role === 'teacher') {
    return (await q<{ n: number }>(
      `select count(*) as n from enrolment e join class cl on cl.id = e.class_id
        where e.child_id = $1 and e.status = 'active'
          and exists (select 1 from staff_assignment a where a.class_id = cl.id and a.staff_id = $2)`, [childId, user.staff_id]))[0].n > 0;
  }
  return ['owner', 'director', 'admin', 'finance'].includes(user.role);
}
