// The student record across its whole life at the school: certified letters and exit.

import { withdrawFromClub } from './clubs';
import { log, nextNumber } from './collection';
import { getDb } from './db';
import { addDays, fmt } from './money';

export const LETTER_KINDS: Record<string, string> = {
  enrolment: 'Certificate of Enrolment',
  visa: 'Letter of Certification for a Visa Application',
  completion: 'Certificate of Attendance and Completion',
  fees: 'Confirmation of Fees Paid',
};

const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`;
};

type Facts = {
  name: string; dob: string; gender: string | null; nationality: string | null; id_number: string | null;
  school: string; entry: string; level: string | null; class_name: string | null; year: string | null;
  year_start: string | null; year_end: string | null; parents: string; exit_date: string | null;
  present: number; marked: number; invoiced: number; paid: number;
};

/** Build the wording of a letter from the record. DUMMY WORDING: the school supplies its own text and a Thai version. */
export function letterBody(kind: string, f: Facts, purpose: string, today: string): string {
  const who = `${f.name}, born on ${longDate(f.dob)}${f.nationality ? `, a ${f.nationality} national` : ''}${f.id_number ? ` holding identification number ${f.id_number}` : ''}`;
  const pronoun = f.gender === 'Male' ? 'He' : f.gender === 'Female' ? 'She' : 'The child';
  const current = f.level ? `${pronoun} is currently enrolled in ${f.level} (class ${f.class_name}) for academic year ${f.year?.replace('AY', '')}.` : '';
  // A letter can be issued after acceptance but before the first day.
  const since = f.entry > today ? `is enrolled to start on ${longDate(f.entry)}` : `has attended the school since ${longDate(f.entry)}`;
  const request = `This letter is issued at the request of the parents for the purpose of ${purpose.trim().replace(/\.$/, '')}.`;

  if (kind === 'visa') {
    return [
      `This is to certify that ${who}, is a full-time student of ${f.school} and ${since}.`,
      `${current} The academic year runs from ${f.year_start ? longDate(f.year_start) : 'May'} to ${f.year_end ? longDate(f.year_end) : 'March'}, and the child is expected to attend throughout.`,
      `The school's records name the following as the child's parents or guardians: ${f.parents}.`,
      request,
    ].join('\n\n');
  }
  if (kind === 'completion') {
    const until = f.exit_date ? longDate(f.exit_date) : longDate(today);
    return [
      `This is to certify that ${who}, attended ${f.school} from ${longDate(f.entry)} to ${until}.`,
      f.level ? `${pronoun} last studied in ${f.level} (class ${f.class_name}).` : '',
      f.marked ? `During the most recent academic year the child was present on ${f.present} of ${f.marked} recorded school days.` : '',
      `The child leaves the school in good standing. ${request}`,
    ].filter(Boolean).join('\n\n');
  }
  if (kind === 'fees') {
    return [
      `This is to confirm that the following fees were charged and paid for ${f.name}, a student of ${f.school}, for academic year ${f.year?.replace('AY', '') ?? ''}.`,
      `Total invoiced: THB ${fmt(f.invoiced)}.\nTotal received as at ${longDate(today)}: THB ${fmt(f.paid)}.\nBalance outstanding: THB ${fmt(f.invoiced - f.paid)}.`,
      request,
    ].join('\n\n');
  }
  return [
    `This is to certify that ${who}, is a student of ${f.school} and ${since}.`,
    current,
    request,
  ].filter(Boolean).join('\n\n');
}

export type LetterInput = { kind: string; addressedTo: string; purpose: string; signatoryName: string; signatoryTitle: string };

/** Issue a numbered letter. The wording is stored as issued and never changed afterwards. */
export async function issueLetter(entityId: number, childId: number, yearId: number, a: LetterInput, today: string, issuedBy: string): Promise<{ id?: number; error?: string }> {
  if (!(a.kind in LETTER_KINDS)) return { error: 'Choose a type of letter.' };
  if (!a.purpose.trim()) return { error: 'State what the letter is for.' };
  if (!a.signatoryName.trim()) return { error: 'A signatory is required.' };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const f = (await tx.query<Facts>(
      `select c.name, c.dob, c.gender, c.nationality, c.id_number, e.name_en as school, c.exit_date,
              (select min(start_date)::text from enrolment where child_id = c.id) as entry,
              l.name as level, cy.class_name, y.name as year,
              (select min(start_date)::text from term where year_id = cy.year_id) as year_start,
              (select max(end_date)::text from term where year_id = cy.year_id) as year_end,
              coalesce((select string_agg(g.name || ' (' || g.relationship || ')', ', ' order by g.id) from guardian g where g.family_id = c.family_id), 'not recorded') as parents,
              (select count(*) from student_attendance a join class cl on cl.id = a.class_id where a.child_id = c.id and cl.year_id = $3 and a.status in ('present', 'late')) as present,
              (select count(*) from student_attendance a join class cl on cl.id = a.class_id where a.child_id = c.id and cl.year_id = $3) as marked,
              coalesce((select sum(i.total) from invoice i join term t on t.id = i.term_id where i.child_id = c.id and t.year_id = $3), 0)::bigint as invoiced,
              coalesce((select sum(pa.amount) from payment_allocation pa join invoice i on i.id = pa.invoice_id join term t on t.id = i.term_id
                         where i.child_id = c.id and t.year_id = $3), 0)::bigint as paid
         from child c
         join entity e on e.id = c.entity_id
         left join child_year cy on cy.child_id = c.id and cy.year_id = $3
         left join level l on l.id = cy.level_id
         left join academic_year y on y.id = cy.year_id
        where c.id = $1 and c.entity_id = $2`, [childId, entityId, yearId])).rows[0];
    if (!f || !f.entry) return { error: 'This child has no enrolment to certify.' };
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const seq = await nextNumber(tx, entityId, 'letter');
    const number = `${entity.code}-LTR-${today.slice(2, 4)}-${String(seq).padStart(4, '0')}`;
    const id = (await tx.query<{ id: number }>(
      `insert into letter (entity_id, child_id, number, kind, addressed_to, purpose, title, body, signatory_name, signatory_title, issued_on, issued_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
      [entityId, childId, number, a.kind, a.addressedTo.trim() || 'To whom it may concern', a.purpose.trim(), LETTER_KINDS[a.kind],
        letterBody(a.kind, f, a.purpose, today), a.signatoryName.trim(), a.signatoryTitle.trim() || 'School Director', today, issuedBy])).rows[0].id;
    await log(tx, 'letter_issued', number, `child ${childId}: ${LETTER_KINDS[a.kind]}`);
    return { id };
  });
}

/** Record that a child has left the school: closes the class place and any club places. No refund is calculated. */
export async function recordExit(entityId: number, childId: number, exitDate: string, reason: string, destination: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exitDate)) return 'A last day is required.';
  if (!reason.trim()) return 'A reason is required.';
  const db = await getDb();
  const clubs = await db.transaction(async (tx) => {
    const c = (await tx.query<{ exit_date: string | null }>('select exit_date from child where id = $1 and entity_id = $2', [childId, entityId])).rows[0];
    if (!c) return null;
    if (c.exit_date) return 'done';
    await tx.query('update child set exit_date = $2, exit_reason = $3, exit_destination = $4 where id = $1', [childId, exitDate, reason.trim(), destination.trim() || null]);
    await tx.query("update enrolment set status = 'withdrawn', end_date = $2, reason = $3 where child_id = $1 and status = 'active'", [childId, exitDate, `Left the school: ${reason.trim()}`]);
    await log(tx, 'child_exit', `child ${childId}`, `${exitDate}: ${reason.trim()}`);
    return (await tx.query<{ id: number }>("select id from club_enrolment where child_id = $1 and status in ('enrolled', 'waitlisted')", [childId])).rows;
  });
  if (clubs === null) return 'Child not found.';
  if (clubs === 'done') return 'This child has already left.';
  for (const e of clubs) await withdrawFromClub(entityId, e.id, addDays(exitDate, 1), 'Left the school');
  return null;
}
