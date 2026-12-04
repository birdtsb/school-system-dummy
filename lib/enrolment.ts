// Class moves within a year, and year-end progression into the next year.

import { log } from './collection';
import { getDb, type Queryable } from './db';
import { addDays } from './money';

type ClassInfo = { id: number; name: string; year_id: number; level_id: number; level_sort: number; capacity: number; enrolled: number };

async function classInfo(tx: Queryable, entityId: number, classId: number): Promise<ClassInfo | undefined> {
  return (await tx.query<ClassInfo>(
    `select cl.id, cl.name, cl.year_id, cl.level_id, l.sort as level_sort, cl.capacity,
            (select count(*) from enrolment e where e.class_id = cl.id and e.status = 'active') as enrolled
       from class cl join level l on l.id = cl.level_id
      where cl.id = $1 and cl.entity_id = $2`, [classId, entityId])).rows[0];
}

// ------------------------------------------------------------------ class move

/**
 * Move a child to another class in the same academic year, keeping history.
 * The old enrolment is closed the day before; a new one opens on the move date.
 * Returns a message when the move is refused, or null when done.
 */
export async function moveChild(entityId: number, childId: number, toClassId: number, moveDate: string, reason: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const target = await classInfo(tx, entityId, toClassId);
    if (!target) return 'Choose a class.';
    const current = (await tx.query<{ id: number; class_id: number; start_date: string; class_name: string; level_id: number }>(
      `select e.id, e.class_id, e.start_date, cl.name as class_name, cl.level_id
         from enrolment e join class cl on cl.id = e.class_id
        where e.child_id = $1 and e.entity_id = $2 and e.year_id = $3 and e.status = 'active'`,
      [childId, entityId, target.year_id])).rows[0];
    if (!current) return 'This child has no active enrolment in that year.';
    if (current.class_id === toClassId) return 'The child is already in that class.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(moveDate)) return 'A move date is required.';
    if (moveDate <= current.start_date) return `The move date must be after ${current.start_date}, when the current enrolment started.`;
    if (target.enrolled >= target.capacity) return `${target.name} is full.`;
    if (!reason.trim()) return 'A reason is required, because it is kept in the history.';

    await tx.query("update enrolment set status = 'moved', end_date = $2 where id = $1", [current.id, addDays(moveDate, -1)]);
    await tx.query(
      `insert into enrolment (entity_id, child_id, class_id, start_date, year_id, status, reason)
       values ($1, $2, $3, $4, $5, 'active', $6)`,
      [entityId, childId, toClassId, moveDate, target.year_id, reason.trim()]);
    await log(tx, 'class_move', `child ${childId}`, `${current.class_name} to ${target.name} on ${moveDate}: ${reason.trim()}`);
    return null;
  });
}

// ------------------------------------------------------------------- next year

export type Year = { id: number; name: string };

export async function nextYearOf(tx: Queryable, yearId: number): Promise<Year | undefined> {
  const y = (await tx.query<Year>('select id, name from academic_year where id = $1', [yearId])).rows[0];
  const nextName = `AY${Number(y.name.slice(2)) + 1}`;
  return (await tx.query<Year>('select id, name from academic_year where name = $1', [nextName])).rows[0];
}

/**
 * Create the next academic year by copying this one: term dates moved 52 weeks on,
 * the same classes, and the same price list and subsidy rates for every entity.
 */
export async function setUpNextYear(fromYearId: number): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    if (await nextYearOf(tx, fromYearId)) return;
    const from = (await tx.query<Year>('select id, name from academic_year where id = $1', [fromYearId])).rows[0];
    const name = `AY${Number(from.name.slice(2)) + 1}`;
    const to = (await tx.query<{ id: number }>('insert into academic_year (name) values ($1) returning id', [name])).rows[0].id;
    await tx.query(
      `insert into term (year_id, seq, name, start_date, end_date, teaching_weeks, due_date)
       select $2, seq, name, start_date + 364, end_date + 364, teaching_weeks, due_date + 364 from term where year_id = $1`, [fromYearId, to]);
    await tx.query(
      'insert into class (entity_id, year_id, level_id, name, capacity) select entity_id, $2, level_id, name, capacity from class where year_id = $1 order by id', [fromYearId, to]);
    await tx.query(
      'insert into price_list (entity_id, year_id, level_id, fee_item_id, amount) select entity_id, $2, level_id, fee_item_id, amount from price_list where year_id = $1', [fromYearId, to]);
    await tx.query(
      'insert into subsidy_rate (entity_id, year_id, level_id, amount) select entity_id, $2, level_id, amount from subsidy_rate where year_id = $1', [fromYearId, to]);
    await log(tx, 'year_setup', name, `copied from ${from.name}`);
  });
}

// ----------------------------------------------------------------- progression

export type ProgressionResult = { promoted: number; repeating: number; graduated: number; leaving: number; refused: string[] };

/**
 * Apply year-end decisions. Each decision is 'class:<id>' (a class in the next year),
 * 'graduate' or 'leave'. A child already decided is skipped, so the run can be repeated safely.
 */
export async function runProgression(entityId: number, fromYearId: number, decisions: Record<number, string>, now: string): Promise<ProgressionResult> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const result: ProgressionResult = { promoted: 0, repeating: 0, graduated: 0, leaving: 0, refused: [] };
    const to = await nextYearOf(tx, fromYearId);
    if (!to) return result;
    const firstDay = (await tx.query<{ d: string }>('select min(start_date)::text as d from term where year_id = $1', [to.id])).rows[0].d;
    const children = (await tx.query<{ child_id: number; name: string; level_sort: number }>(
      `select cy.child_id, c.name, l.sort as level_sort
         from child_year cy join child c on c.id = cy.child_id join level l on l.id = cy.level_id
        where cy.entity_id = $1 and cy.year_id = $2 and cy.status = 'active'
          and not exists (select 1 from progression_decision d where d.child_id = cy.child_id and d.from_year_id = $2)
        order by c.code`, [entityId, fromYearId])).rows;

    for (const child of children) {
      const decision = decisions[child.child_id];
      if (!decision) continue;
      let action: 'promote' | 'repeat' | 'graduate' | 'leave';
      let toClassId: number | null = null;

      if (decision.startsWith('class:')) {
        const target = await classInfo(tx, entityId, Number(decision.slice(6)));
        if (!target || target.year_id !== to.id) { result.refused.push(`${child.name}: class not found in ${to.name}`); continue; }
        if (target.enrolled >= target.capacity) { result.refused.push(`${child.name}: ${target.name} is full`); continue; }
        action = target.level_sort > child.level_sort ? 'promote' : 'repeat';
        toClassId = target.id;
        await tx.query(
          `insert into enrolment (entity_id, child_id, class_id, start_date, year_id, status, reason)
           values ($1, $2, $3, $4, $5, 'active', $6)`,
          [entityId, child.child_id, target.id, firstDay, to.id, action === 'promote' ? 'Year-end progression' : 'Repeating the level']);
      } else {
        action = decision === 'graduate' ? 'graduate' : 'leave';
      }

      await tx.query(
        `insert into progression_decision (entity_id, child_id, from_year_id, to_year_id, action, to_class_id, decided_at)
         values ($1, $2, $3, $4, $5, $6, $7)`, [entityId, child.child_id, fromYearId, to.id, action, toClassId, now]);
      if (action === 'promote') result.promoted++;
      else if (action === 'repeat') result.repeating++;
      else if (action === 'graduate') result.graduated++;
      else result.leaving++;
    }
    await log(tx, 'progression', `entity ${entityId} to ${to.name}`,
      `${result.promoted} promoted, ${result.repeating} repeating, ${result.graduated} graduated, ${result.leaving} leaving, ${result.refused.length} refused`);
    return result;
  });
}
