// Registration: parent application, staff decision, placement into a class.
// Accepting an application creates the family, guardian, consents, child and enrolment
// that the billing engine then reads.

import { log, nextNumber } from './collection';
import { getDb } from './db';
import { linkApplication, markEnrolled } from './crm';
import { cutoffFor, levelCodeForDob } from './placement';

/** The fuller registration answers. Stored on the application, then copied into the records on acceptance. */
export type ApplicationDetails = {
  child: { nickname: string; gender: string; nationality: string; idNumber: string; bloodType: string; previousSchool: string };
  address: string;
  parent1: { email: string; occupation: string; nationality: string };
  parent2: { name: string; relationship: string; phone: string; email: string; occupation: string; nationality: string } | null;
  emergency: { name: string; relationship: string; phone: string; pickup: boolean }[];
};

export type ApplicationInput = {
  details: ApplicationDetails;
  guardianName: string; guardianPhone: string; relationship: string;
  childName: string; childDob: string; thaiNational: boolean;
  requestedStart: string; siblingChildCode: string | null;
  medicalNotes: string | null; consentGeneral: boolean; consentMedical: boolean;
  optionalItemIds: number[];
};

/** Returns a message when the form cannot be accepted, or null when it is fine. */
export function validateApplication(a: ApplicationInput): string | null {
  if (!a.guardianName || !a.guardianPhone || !a.relationship) return 'Guardian name, phone and relationship are required.';
  if (!a.childName || !/^\d{4}-\d{2}-\d{2}$/.test(a.childDob)) return "The child's name and date of birth are required.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.requestedStart)) return 'A start date is required.';
  if (!a.details.address) return 'A home address is required.';
  if (!a.details.child.nationality) return "The child's nationality is required.";
  if (a.details.emergency.length === 0) return 'At least one emergency contact with a phone number is required.';
  if (!a.consentGeneral) return 'Consent to process the application is required.';
  if (a.medicalNotes && !a.consentMedical) return 'Medical notes need explicit consent before the school can store them.';
  if (!levelCodeForDob(a.childDob, cutoffFor(a.requestedStart))) return 'The child is outside the age range for Nursery to K3 in the year they would start.';
  return null;
}

/** leadId links the application to the CRM lead it came from, and moves that lead to "applied". */
export async function submitApplication(entityId: number, a: ApplicationInput, now: string, leadId: number | null = null): Promise<string> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const level = (await tx.query<{ id: number }>('select id from level where code = $1', [levelCodeForDob(a.childDob, cutoffFor(a.requestedStart))])).rows[0];
    const seq = await nextNumber(tx, entityId, 'application');
    const reference = `${entity.code}-APP-27-${String(seq).padStart(4, '0')}`;
    const app = await tx.query<{ id: number }>(
      `insert into application (entity_id, reference, submitted_at, guardian_name, guardian_phone, relationship, child_name, child_dob,
                                thai_national, requested_start, sibling_child_code, medical_notes, consent_general, consent_medical, proposed_level_id, details)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning id`,
      [entityId, reference, now, a.guardianName, a.guardianPhone, a.relationship, a.childName, a.childDob, a.thaiNational,
        a.requestedStart, a.siblingChildCode, a.medicalNotes, a.consentGeneral, a.consentMedical, level.id, JSON.stringify(a.details)]);
    for (const itemId of a.optionalItemIds) {
      await tx.query('insert into application_option values ($1, $2)', [app.rows[0].id, itemId]);
    }
    if (leadId) await linkApplication(tx, entityId, leadId, app.rows[0].id, reference, now);
    await log(tx, 'application_submitted', reference);
    return reference;
  });
}

type AppRow = {
  id: number; reference: string; status: string; guardian_name: string; guardian_phone: string; relationship: string;
  child_name: string; child_dob: string; thai_national: boolean; requested_start: string; sibling_child_code: string | null;
  medical_notes: string | null; consent_general: boolean; consent_medical: boolean; details: ApplicationDetails | null;
};

/**
 * Accept and place. Fails with a message when the class is full or the application is already decided.
 * A sibling code links the child to that sibling's family, within the same entity only (spec O5).
 */
export async function acceptApplication(entityId: number, applicationId: number, classId: number, now: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const app = (await tx.query<AppRow>('select * from application where id = $1 and entity_id = $2', [applicationId, entityId])).rows[0];
    if (!app || !['submitted', 'waitlisted'].includes(app.status)) return 'This application has already been decided.';
    const cls = (await tx.query<{ capacity: number; enrolled: number }>(
      `select cl.capacity, (select count(*) from enrolment e where e.class_id = cl.id and e.status = 'active') as enrolled
         from class cl where cl.id = $1 and cl.entity_id = $2`, [classId, entityId])).rows[0];
    if (!cls) return 'Choose a class.';
    if (cls.enrolled >= cls.capacity) return 'That class is full. Choose another class or put the child on the waitlist.';

    // Family: the sibling's family if the code is found in this entity, otherwise a new one.
    let familyId: number;
    let siblingRank = 1;
    const sibling = app.sibling_child_code
      ? (await tx.query<{ family_id: number }>('select family_id from child where entity_id = $1 and code = $2', [entityId, app.sibling_child_code])).rows[0]
      : undefined;
    if (sibling) {
      familyId = sibling.family_id;
      siblingRank = (await tx.query<{ n: number }>('select count(*) as n from child where family_id = $1', [familyId])).rows[0].n + 1;
    } else {
      const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
      const next = (await tx.query<{ n: number }>(
        "select coalesce(max(substring(code from '[0-9]+$')::int), 0) + 1 as n from family where entity_id = $1", [entityId])).rows[0].n;
      const surname = app.child_name.trim().split(/\s+/).slice(-1)[0];
      familyId = (await tx.query<{ id: number }>(
        'insert into family (entity_id, code, name) values ($1, $2, $3) returning id',
        [entityId, `F-${entity.code}-${String(next).padStart(3, '0')}`, `${surname} family`])).rows[0].id;
    }

    const d = app.details;
    if (d?.address) await tx.query('update family set address = $2 where id = $1 and (address is null or $3::boolean)', [familyId, d.address, !sibling]);
    // Parents are added once per family: a sibling's application does not duplicate them.
    const known = (await tx.query<{ name: string }>('select name from guardian where family_id = $1', [familyId])).rows.map((r) => r.name.toLowerCase());
    if (!known.includes(app.guardian_name.toLowerCase())) {
      await tx.query(
        'insert into guardian (entity_id, family_id, name, phone, relationship, email, occupation, nationality) values ($1, $2, $3, $4, $5, $6, $7, $8)',
        [entityId, familyId, app.guardian_name, app.guardian_phone, app.relationship, d?.parent1.email || null, d?.parent1.occupation || null, d?.parent1.nationality || null]);
    }
    if (d?.parent2?.name && !known.includes(d.parent2.name.toLowerCase())) {
      await tx.query(
        'insert into guardian (entity_id, family_id, name, phone, relationship, email, occupation, nationality) values ($1, $2, $3, $4, $5, $6, $7, $8)',
        [entityId, familyId, d.parent2.name, d.parent2.phone, d.parent2.relationship, d.parent2.email || null, d.parent2.occupation || null, d.parent2.nationality || null]);
    }
    await tx.query("insert into consent (entity_id, family_id, purpose, version, given_by, given_at) values ($1, $2, 'general', 'v1-dummy', $3, $4)",
      [entityId, familyId, app.guardian_name, now]);
    if (app.consent_medical) {
      await tx.query("insert into consent (entity_id, family_id, purpose, version, given_by, given_at) values ($1, $2, 'medical', 'v1-dummy', $3, $4)",
        [entityId, familyId, app.guardian_name, now]);
    }

    const nextCode = (await tx.query<{ n: number }>(
      'select coalesce(max(code::int), $2::int) + 1 as n from child where entity_id = $1', [entityId, entityId * 10000])).rows[0].n;
    const childId = (await tx.query<{ id: number }>(
      `insert into child (entity_id, family_id, code, name, dob, subsidy_eligible, is_new, sibling_rank, medical_notes,
                          nickname, gender, nationality, id_number, blood_type, previous_school)
       values ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
      [entityId, familyId, String(nextCode), app.child_name, app.child_dob, app.thai_national, siblingRank,
        app.consent_medical ? app.medical_notes : null,
        d?.child.nickname || null, d?.child.gender || null, d?.child.nationality || null, d?.child.idNumber || null, d?.child.bloodType || null, d?.child.previousSchool || null])).rows[0].id;
    for (const e of d?.emergency ?? []) {
      await tx.query(
        'insert into emergency_contact (entity_id, child_id, name, relationship, phone, authorised_pickup) values ($1, $2, $3, $4, $5, $6)',
        [entityId, childId, e.name, e.relationship, e.phone, e.pickup]);
    }
    await tx.query('insert into enrolment (entity_id, child_id, class_id, start_date, year_id) select $1, $2, $3, $4, year_id from class where id = $3',
      [entityId, childId, classId, app.requested_start]);
    await tx.query('insert into fee_assignment select $1, fee_item_id from application_option where application_id = $2', [childId, applicationId]);
    await tx.query(
      "update application set status = 'accepted', decided_at = $2, family_id = $3, child_id = $4, class_id = $5 where id = $1",
      [applicationId, now, familyId, childId, classId]);
    const placed = (await tx.query<{ name: string }>('select name from class where id = $1', [classId])).rows[0];
    await markEnrolled(tx, applicationId, placed.name, now);
    await log(tx, 'application_accepted', app.reference, `child ${nextCode}, class ${classId}`);
    return null;
  });
}

export async function setApplicationStatus(entityId: number, applicationId: number, status: 'waitlisted' | 'declined', now: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const r = await tx.query<{ reference: string }>(
      "update application set status = $3, decided_at = $4 where id = $1 and entity_id = $2 and status in ('submitted', 'waitlisted') returning reference",
      [applicationId, entityId, status, now]);
    if (r.rows[0]) await log(tx, `application_${status}`, r.rows[0].reference);
  });
}
