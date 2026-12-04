// School details, term dates and leave types: the parts of setup that are records, not rules.

import { log } from './collection';
import { getDb } from './db';

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export type SchoolProfile = { nameEn: string; nameTh: string; taxId: string; address: string; phone: string; email: string; licenceNo: string };

export async function saveSchoolProfile(entityId: number, a: SchoolProfile): Promise<string | null> {
  if (!a.nameEn.trim() || !a.nameTh.trim()) return 'The school needs a name in English and in Thai.';
  if (!/^\d{13}$/.test(a.taxId.trim())) return 'The tax ID has 13 digits.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.query('update entity set name_en = $2, name_th = $3, tax_id = $4, address = $5, phone = $6, email = $7, licence_no = $8 where id = $1',
      [entityId, a.nameEn.trim(), a.nameTh.trim(), a.taxId.trim(), a.address.trim() || null, a.phone.trim() || null, a.email.trim() || null, a.licenceNo.trim() || null]);
    await log(tx, 'school_profile_saved', a.nameEn.trim(), '', entityId);
    return null;
  });
}

export type TermInput = { termId: number; name: string; startDate: string; endDate: string; teachingWeeks: number; dueDate: string };

/** Change a term's dates. Terms are shared by both schools. Sessions already created for programmes are not moved. */
export async function saveTerm(a: TermInput, entityId: number): Promise<string | null> {
  if (!a.name.trim()) return 'The term needs a name.';
  if (!isDate(a.startDate) || !isDate(a.endDate) || !isDate(a.dueDate)) return 'Enter the first day, the last day and the date fees fall due.';
  if (a.endDate <= a.startDate) return 'The last day must be after the first day.';
  if (!(Number.isInteger(a.teachingWeeks) && a.teachingWeeks >= 1 && a.teachingWeeks <= 30)) return 'Teaching weeks must be between 1 and 30.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const t = (await tx.query<{ year_id: number; seq: number }>('select year_id, seq from term where id = $1', [a.termId])).rows[0];
    if (!t) return 'Term not found.';
    const clash = (await tx.query<{ name: string }>(
      'select name from term where year_id = $1 and id <> $2 and start_date <= $4::date and end_date >= $3::date', [t.year_id, a.termId, a.startDate, a.endDate])).rows[0];
    if (clash) return `These dates overlap ${clash.name}.`;
    const issued = (await tx.query<{ n: number }>("select count(*) as n from invoice where term_id = $1 and kind = 'term'", [a.termId])).rows[0].n;
    const before = (await tx.query<{ teaching_weeks: number; start_date: string }>('select teaching_weeks, start_date from term where id = $1', [a.termId])).rows[0];
    if (issued && (before.teaching_weeks !== a.teachingWeeks || before.start_date !== a.startDate)) {
      return `${issued} invoices are already issued for this term, so its first day and teaching weeks can no longer change. The last day and due date can.`;
    }
    await tx.query('update term set name = $2, start_date = $3, end_date = $4, teaching_weeks = $5, due_date = $6 where id = $1',
      [a.termId, a.name.trim(), a.startDate, a.endDate, a.teachingWeeks, a.dueDate]);
    await log(tx, 'term_saved', a.name.trim(), `${a.startDate} to ${a.endDate}, ${a.teachingWeeks} weeks, fees due ${a.dueDate}`, entityId);
    return null;
  });
}

export type LeaveTypeInput = { id: number | null; name: string; paid: boolean; days: number };

export async function saveLeaveTypes(rows: LeaveTypeInput[], entityId: number): Promise<string | null> {
  for (const r of rows) {
    if (!r.name.trim()) return 'Every leave type needs a name.';
    if (!(r.days >= 0 && r.days <= 365)) return `${r.name}: days a year must be between 0 and 365.`;
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    for (const r of rows) {
      if (r.id) await tx.query('update leave_type set name = $2, paid = $3, days_per_year = $4 where id = $1', [r.id, r.name.trim(), r.paid, r.days]);
      else await tx.query('insert into leave_type (name, paid, days_per_year) values ($1, $2, $3)', [r.name.trim(), r.paid, r.days]);
    }
    await log(tx, 'leave_types_saved', `${rows.length} leave types`, '', entityId);
    return null;
  });
}
