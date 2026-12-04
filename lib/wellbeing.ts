// Health records and incident records. This is sensitive personal data: finance and HR do not
// see it, a teacher sees it only for the classes they are rostered to, and every change is logged.

import type { User } from './auth';
import { log, nextNumber } from './collection';
import { getDb, type Queryable } from './db';

export const INCIDENT_CATEGORY: Record<string, string> = {
  injury: 'Injury or accident', illness: 'Illness at school', behaviour: 'Behaviour', safeguarding: 'Safeguarding concern', property: 'Lost or damaged property', other: 'Other',
};
export const SEVERITY: Record<string, string> = { minor: 'Minor, no treatment', first_aid: 'First aid given', medical: 'Seen by a doctor or nurse', serious: 'Serious: hospital or emergency' };
export const LOG_KIND: Record<string, string> = { illness: 'Illness', medication: 'Medication given', checkup: 'Health check', vaccination: 'Vaccination', growth: 'Height and weight', other: 'Other' };

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const clean = (v: string) => v.trim() || null;

/** May this person see health and incident records at all? */
export function seesHealth(user: User): boolean {
  return ['owner', 'director', 'admin', 'teacher'].includes(user.role);
}

/** The classes a person may see records for: null means every class in the school. */
export async function healthClassIds(tx: Queryable, user: User, yearId: number): Promise<number[] | null> {
  if (user.role !== 'teacher') return null;
  return (await tx.query<{ class_id: number }>(
    'select a.class_id from staff_assignment a join class cl on cl.id = a.class_id where a.staff_id = $1 and cl.year_id = $2', [user.staff_id, yearId])).rows.map((r) => r.class_id);
}

/** A teacher may open a child's record only while the child is in one of their classes. Office roles may open any child in their school. */
export async function canSeeChildHealth(tx: Queryable, user: User, childId: number): Promise<boolean> {
  if (!seesHealth(user)) return false;
  const c = (await tx.query<{ entity_id: number }>('select entity_id from child where id = $1', [childId])).rows[0];
  if (!c || (user.entity_id !== null && user.entity_id !== c.entity_id)) return false;
  if (user.role !== 'teacher') return true;
  return (await tx.query<{ n: number }>(
    `select count(*) as n from enrolment e join staff_assignment a on a.class_id = e.class_id where e.child_id = $1 and e.status = 'active' and a.staff_id = $2`, [childId, user.staff_id])).rows[0].n > 0;
}

export type HealthProfileInput = { allergies: string; conditions: string; medications: string; dietary: string; doctor: string; hospital: string; insurance: string; vaccinations: string; notes: string };

export async function saveHealthProfile(entityId: number, childId: number, a: HealthProfileInput, by: string, today: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ name: string }>('select name from child where id = $1 and entity_id = $2', [childId, entityId])).rows[0];
    if (!child) return 'Child not found.';
    await tx.query(
      `insert into health_profile (child_id, entity_id, allergies, conditions, medications, dietary, doctor, hospital, insurance, vaccinations, notes, updated_by, updated_on)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       on conflict (child_id) do update set allergies = excluded.allergies, conditions = excluded.conditions, medications = excluded.medications, dietary = excluded.dietary,
         doctor = excluded.doctor, hospital = excluded.hospital, insurance = excluded.insurance, vaccinations = excluded.vaccinations, notes = excluded.notes,
         updated_by = excluded.updated_by, updated_on = excluded.updated_on`,
      [childId, entityId, clean(a.allergies), clean(a.conditions), clean(a.medications), clean(a.dietary), clean(a.doctor), clean(a.hospital), clean(a.insurance), clean(a.vaccinations), clean(a.notes), by, today]);
    // The audit log says that the record changed, not what it says.
    await log(tx, 'health_profile_saved', child.name, '', entityId);
    return null;
  });
}

export type HealthLogInput = { date: string; kind: string; detail: string; heightCm: number | null; weightKg: number | null; temperature: number | null; action: string };

export async function addHealthLog(entityId: number, childId: number, a: HealthLogInput, by: string, now: string): Promise<string | null> {
  if (!isDate(a.date)) return 'Enter the date.';
  if (!(a.kind in LOG_KIND)) return 'Choose what kind of entry this is.';
  if (a.kind === 'growth' && !a.heightCm && !a.weightKg) return 'Enter a height or a weight.';
  if (a.kind !== 'growth' && !a.detail.trim()) return 'Describe what happened.';
  if (a.heightCm !== null && !(a.heightCm > 30 && a.heightCm < 200)) return 'Height is in centimetres, for example 104.5.';
  if (a.weightKg !== null && !(a.weightKg > 3 && a.weightKg < 100)) return 'Weight is in kilograms, for example 16.2.';
  if (a.temperature !== null && !(a.temperature > 30 && a.temperature < 45)) return 'Temperature is in degrees Celsius, for example 37.8.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ name: string }>('select name from child where id = $1 and entity_id = $2', [childId, entityId])).rows[0];
    if (!child) return 'Child not found.';
    await tx.query(
      `insert into health_log (entity_id, child_id, log_date, kind, detail, height_cm, weight_kg, temperature, action, recorded_by, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [entityId, childId, a.date, a.kind, a.detail.trim() || 'Height and weight check', a.heightCm, a.weightKg, a.temperature, clean(a.action), by, now]);
    await log(tx, 'health_log_added', child.name, LOG_KIND[a.kind], entityId);
    return null;
  });
}

/** Height and weight for a whole class in one go, as done once or twice a term. Rows left blank are skipped. */
export async function saveClassGrowth(entityId: number, classId: number, date: string, rows: { childId: number; heightCm: number | null; weightKg: number | null }[], by: string, now: string): Promise<{ saved: number; error?: string }> {
  if (!isDate(date)) return { saved: 0, error: 'Enter the date of the check.' };
  const filled = rows.filter((r) => r.heightCm || r.weightKg);
  for (const r of filled) {
    if (r.heightCm !== null && !(r.heightCm > 30 && r.heightCm < 200)) return { saved: 0, error: 'A height is out of range. Heights are in centimetres.' };
    if (r.weightKg !== null && !(r.weightKg > 3 && r.weightKg < 100)) return { saved: 0, error: 'A weight is out of range. Weights are in kilograms.' };
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    const members = (await tx.query<{ child_id: number }>("select child_id from enrolment where class_id = $1 and entity_id = $2 and status = 'active'", [classId, entityId])).rows.map((r) => r.child_id);
    let saved = 0;
    for (const r of filled) {
      if (!members.includes(r.childId)) continue;
      await tx.query("delete from health_log where child_id = $1 and log_date = $2 and kind = 'growth'", [r.childId, date]);
      await tx.query(
        `insert into health_log (entity_id, child_id, log_date, kind, detail, height_cm, weight_kg, recorded_by, created_at) values ($1, $2, $3, 'growth', 'Height and weight check', $4, $5, $6, $7)`,
        [entityId, r.childId, date, r.heightCm, r.weightKg, by, now]);
      saved++;
    }
    if (saved) await log(tx, 'class_growth_saved', `class ${classId}`, `${saved} children on ${date}`, entityId);
    return { saved };
  });
}

export type IncidentInput = {
  childId: number; date: string; time: string; location: string; category: string; severity: string; description: string; actionTaken: string; witnesses: string;
  parentInformed: boolean; parentHow: string; followUp: string;
};

export async function reportIncident(entityId: number, a: IncidentInput, who: { id: number; name: string }, now: string): Promise<{ id?: number; error?: string }> {
  if (!a.childId) return { error: 'Choose the child.' };
  if (!isDate(a.date)) return { error: 'Enter the date it happened.' };
  if (!a.location.trim()) return { error: 'Say where it happened.' };
  if (!(a.category in INCIDENT_CATEGORY)) return { error: 'Choose a category.' };
  if (!(a.severity in SEVERITY)) return { error: 'Choose how serious it was.' };
  if (!a.description.trim()) return { error: 'Describe what happened.' };
  if (!a.actionTaken.trim()) return { error: 'Say what was done at the time.' };
  if (a.parentInformed && !a.parentHow.trim()) return { error: 'Say how the parent was told, for example by phone or at pick-up.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const child = (await tx.query<{ name: string }>('select name from child where id = $1 and entity_id = $2', [a.childId, entityId])).rows[0];
    if (!child) return { error: 'Child not found.' };
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const seq = await nextNumber(tx, entityId, 'incident');
    const number = `${entity.code}-INC-${a.date.slice(2, 4)}-${String(seq).padStart(4, '0')}`;
    const id = (await tx.query<{ id: number }>(
      `insert into incident (entity_id, number, child_id, occurred_on, occurred_time, location, category, severity, description, action_taken, witnesses,
                             parent_informed, parent_informed_at, parent_informed_how, follow_up, reported_by, reported_by_id, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning id`,
      [entityId, number, a.childId, a.date, /^\d{2}:\d{2}$/.test(a.time) ? a.time : null, a.location.trim(), a.category, a.severity, a.description.trim(), a.actionTaken.trim(), clean(a.witnesses),
        a.parentInformed, a.parentInformed ? now.slice(0, 16) : null, a.parentInformed ? a.parentHow.trim() : null, clean(a.followUp), who.name, who.id, now])).rows[0].id;
    await log(tx, 'incident_reported', number, `${child.name}: ${INCIDENT_CATEGORY[a.category]}, ${a.severity.replace('_', ' ')}`, entityId);
    return { id };
  });
}

export async function markParentInformed(entityId: number, incidentId: number, how: string, by: string, now: string): Promise<string | null> {
  if (!how.trim()) return 'Say how the parent was told.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const r = await tx.query<{ number: string }>(
      'update incident set parent_informed = true, parent_informed_at = $3, parent_informed_how = $4 where id = $1 and entity_id = $2 and not parent_informed returning number',
      [incidentId, entityId, now.slice(0, 16), `${how.trim()} (${by})`]);
    if (!r.rows[0]) return 'The parent is already recorded as informed.';
    await log(tx, 'incident_parent_informed', r.rows[0].number, how.trim(), entityId);
    return null;
  });
}

/** Close an incident. A doctor-level or serious incident is closed by a director or the owner, not by the person who reported it. */
export async function closeIncident(entityId: number, incidentId: number, note: string, who: { name: string; role: string }, today: string): Promise<string | null> {
  if (!note.trim()) return 'Say how it was resolved.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const inc = (await tx.query<{ number: string; severity: string; status: string; parent_informed: boolean }>('select number, severity, status, parent_informed from incident where id = $1 and entity_id = $2', [incidentId, entityId])).rows[0];
    if (!inc) return 'Incident not found.';
    if (inc.status === 'closed') return 'This incident is already closed.';
    if (!inc.parent_informed) return 'Record that the parent has been told before closing.';
    if (['medical', 'serious'].includes(inc.severity) && !['owner', 'director'].includes(who.role)) return 'An incident that needed a doctor or a hospital is closed by a director.';
    if (who.role === 'teacher') return 'The school office closes incidents.';
    await tx.query("update incident set status = 'closed', closed_by = $2, closed_on = $3, closed_note = $4 where id = $1", [incidentId, who.name, today, note.trim()]);
    await log(tx, 'incident_closed', inc.number, note.trim(), entityId);
    return null;
  });
}
