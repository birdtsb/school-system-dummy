// CRM: prospective families, questionnaire, pipeline, and hand-over to registration.

import { log, nextNumber } from './collection';
import { getDb, type Queryable } from './db';

// ------------------------------------------------------------ reference lists
// DUMMY LISTS. The school replaces these with its own wording.

export const PRIORITIES: Record<string, string> = {
  english: 'English programme',
  play: 'Play-based learning',
  class_size: 'Small class size',
  teachers: 'Teacher quality',
  location: 'Location and travel time',
  fees: 'Fees',
  facilities: 'Facilities and safety',
  hours: 'Care hours and meals',
  pathway: 'Pathway to primary school',
  community: 'Parent community',
};

export const SOURCES = ['Walk-in', 'Website form', 'LINE', 'Referral', 'Open house', 'Social media'];

export const SCHOOL_STATUS: Record<string, string> = {
  considering: 'Considering',
  applied: 'Applied there',
  attending: 'Attending now',
  attended: 'Attended before',
};

export const LOST_REASONS = ['Chose another school', 'Fees', 'Location', 'Not ready yet', 'No seat available', 'No response'];

export const STAGES = ['new', 'contacted', 'visit_booked', 'visited', 'applied', 'enrolled'] as const;
export type Stage = (typeof STAGES)[number] | 'lost';

export const STAGE_LABEL: Record<Stage, string> = {
  new: 'New', contacted: 'Contacted', visit_booked: 'Visit booked', visited: 'Visited',
  applied: 'Applied', enrolled: 'Enrolled', lost: 'Lost',
};

// --------------------------------------------------------------- pure helpers

/** Staff can move a lead forward by hand up to "visited"; "applied" and "enrolled" come only from registration. */
export function canSetStage(from: Stage, to: Stage): boolean {
  if (from === 'lost' || from === 'enrolled') return false;
  if (to === 'lost') return true;
  if (to === 'applied' || to === 'enrolled' || to === 'new') return false;
  if (from === 'applied') return false;
  return STAGES.indexOf(to) > STAGES.indexOf(from as (typeof STAGES)[number]);
}

/** Rank priorities across leads: first choice scores 3, second 2, third 1. */
export function scorePriorities(rows: { code: string; rank: number }[]): { code: string; score: number; first: number; mentions: number }[] {
  const by = new Map<string, { code: string; score: number; first: number; mentions: number }>();
  for (const r of rows) {
    const e = by.get(r.code) ?? { code: r.code, score: 0, first: 0, mentions: 0 };
    e.score += 4 - r.rank;
    e.mentions += 1;
    if (r.rank === 1) e.first += 1;
    by.set(r.code, e);
  }
  return [...by.values()].sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
}

/** Share of leads that reached registration, as a whole percentage. */
export function conversionRate(counts: Partial<Record<Stage, number>>): number {
  const total = Object.values(counts).reduce((s, n) => s + (n ?? 0), 0);
  return total ? Math.round((((counts.applied ?? 0) + (counts.enrolled ?? 0)) / total) * 100) : 0;
}

// ------------------------------------------------------------------- database

export type Questionnaire = {
  priorities: string[]; // codes in rank order, up to three
  schools: { name: string; status: string }[];
  decisionBy: string | null;
};

export type LeadInput = Questionnaire & {
  source: string; owner: string;
  guardianName: string; guardianPhone: string; relationship: string;
  childName: string; childDob: string; thaiNational: boolean;
  intendedStart: string; siblingChildCode: string | null; notes: string | null; nextFollowUp: string | null;
};

export function validateLead(a: LeadInput): string | null {
  if (!a.guardianName || !a.guardianPhone) return 'Guardian name and phone are required.';
  if (!a.childName || !/^\d{4}-\d{2}-\d{2}$/.test(a.childDob)) return "The child's name and date of birth are required.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.intendedStart)) return 'An intended start date is required.';
  if (new Set(a.priorities).size !== a.priorities.length) return 'Choose a different priority for each rank.';
  return null;
}

async function activity(tx: Queryable, leadId: number, now: string, kind: string, detail: string): Promise<void> {
  await tx.query('insert into lead_activity (lead_id, at, kind, detail) values ($1, $2, $3, $4)', [leadId, now, kind, detail]);
}

async function writeQuestionnaire(tx: Queryable, leadId: number, qn: Questionnaire): Promise<void> {
  await tx.query('delete from lead_priority where lead_id = $1', [leadId]);
  await tx.query('delete from lead_school where lead_id = $1', [leadId]);
  let rank = 1;
  for (const code of qn.priorities.filter((c) => c in PRIORITIES).slice(0, 3)) {
    await tx.query('insert into lead_priority (lead_id, rank, code) values ($1, $2, $3)', [leadId, rank++, code]);
  }
  for (const s of qn.schools.filter((x) => x.name.trim() && x.status in SCHOOL_STATUS)) {
    await tx.query('insert into lead_school (lead_id, school_name, status) values ($1, $2, $3)', [leadId, s.name.trim(), s.status]);
  }
  await tx.query('update lead set decision_by = $2 where id = $1', [leadId, qn.decisionBy]);
}

export async function createLead(entityId: number, a: LeadInput, now: string): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const seq = await nextNumber(tx, entityId, 'lead');
    const reference = `${entity.code}-LEAD-${String(seq).padStart(4, '0')}`;
    const id = (await tx.query<{ id: number }>(
      `insert into lead (entity_id, reference, created_at, source, owner, guardian_name, guardian_phone, relationship,
                         child_name, child_dob, thai_national, intended_start, sibling_child_code, notes, next_follow_up)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
      [entityId, reference, now, a.source, a.owner || 'Admissions', a.guardianName, a.guardianPhone, a.relationship,
        a.childName, a.childDob, a.thaiNational, a.intendedStart, a.siblingChildCode, a.notes, a.nextFollowUp])).rows[0].id;
    await writeQuestionnaire(tx, id, a);
    await activity(tx, id, now, 'created', `Enquiry recorded from ${a.source}`);
    await log(tx, 'lead_created', reference);
    return id;
  });
}

export async function saveQuestionnaire(entityId: number, leadId: number, qn: Questionnaire, now: string): Promise<string | null> {
  if (new Set(qn.priorities).size !== qn.priorities.length) return 'Choose a different priority for each rank.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const lead = (await tx.query<{ id: number }>('select id from lead where id = $1 and entity_id = $2', [leadId, entityId])).rows[0];
    if (!lead) return 'Lead not found.';
    await writeQuestionnaire(tx, leadId, qn);
    await activity(tx, leadId, now, 'questionnaire', 'Questionnaire updated');
    return null;
  });
}

export async function setLeadStage(
  entityId: number, leadId: number, to: Stage, extra: { visitDate?: string; lostReason?: string; lostTo?: string }, now: string,
): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const lead = (await tx.query<{ stage: Stage }>('select stage from lead where id = $1 and entity_id = $2', [leadId, entityId])).rows[0];
    if (!lead) return 'Lead not found.';
    if (!canSetStage(lead.stage, to)) return `A lead at "${STAGE_LABEL[lead.stage]}" cannot be set to "${STAGE_LABEL[to]}".`;
    if (to === 'visit_booked' && !/^\d{4}-\d{2}-\d{2}$/.test(extra.visitDate ?? '')) return 'A visit date is required.';
    if (to === 'lost' && !extra.lostReason) return 'A reason is required when a lead is lost.';
    await tx.query(
      `update lead set stage = $2,
              visit_date = coalesce($3::date, visit_date),
              lost_reason = $4, lost_to_school = $5,
              next_follow_up = case when $2 = 'lost' then null when $2 = 'visit_booked' then $3::date else next_follow_up end
        where id = $1`,
      [leadId, to, to === 'visit_booked' ? extra.visitDate : null, to === 'lost' ? extra.lostReason : null, to === 'lost' ? extra.lostTo || null : null]);
    const detail = to === 'visit_booked' ? `School visit booked for ${extra.visitDate}`
      : to === 'lost' ? `Lost: ${extra.lostReason}${extra.lostTo ? `, to ${extra.lostTo}` : ''}`
        : `Stage set to ${STAGE_LABEL[to]}`;
    await activity(tx, leadId, now, 'stage', detail);
    return null;
  });
}

export async function addLeadNote(entityId: number, leadId: number, text: string, followUp: string | null, now: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const lead = (await tx.query<{ id: number }>('select id from lead where id = $1 and entity_id = $2', [leadId, entityId])).rows[0];
    if (!lead) return;
    if (text.trim()) await activity(tx, leadId, now, 'note', text.trim());
    if (followUp && /^\d{4}-\d{2}-\d{2}$/.test(followUp)) {
      await tx.query('update lead set next_follow_up = $2 where id = $1', [leadId, followUp]);
      await activity(tx, leadId, now, 'follow_up', `Follow-up set for ${followUp}`);
    }
  });
}

/** Called by registration: the family submitted an application from this lead. */
export async function linkApplication(tx: Queryable, entityId: number, leadId: number, applicationId: number, reference: string, now: string): Promise<void> {
  const r = await tx.query<{ id: number }>(
    `update lead set stage = 'applied', application_id = $3, next_follow_up = null
      where id = $1 and entity_id = $2 and stage not in ('applied', 'enrolled') returning id`, [leadId, entityId, applicationId]);
  if (!r.rows[0]) return;
  await tx.query('update application set lead_id = $2 where id = $1', [applicationId, leadId]);
  await activity(tx, leadId, now, 'converted', `Application ${reference} submitted by the parent`);
}

/** Called by registration: the application from this lead was accepted and the child placed. */
export async function markEnrolled(tx: Queryable, applicationId: number, className: string, now: string): Promise<void> {
  const r = await tx.query<{ id: number }>(
    "update lead set stage = 'enrolled' where application_id = $1 and stage = 'applied' returning id", [applicationId]);
  if (r.rows[0]) await activity(tx, r.rows[0].id, now, 'enrolled', `Accepted and placed in ${className}`);
}
