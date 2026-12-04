// HR: leave requests and balances, staff as club instructors, and the payroll input sheet.

import { closedDates } from './calendar';
import { log } from './collection';
import { getDb, type Queryable } from './db';
import { lastDayOfMonth, unpaidDeduction, workingDays, workingDaysInMonth } from './hr-rules';
import { rulesFor } from './settings';

export type Balance = { leave_type_id: number; name: string; paid: boolean; allowance: number; approved: number; pending: number };

/** Leave used and left per type for a calendar year. */
export async function leaveBalances(tx: Queryable, staffId: number, year: string): Promise<Balance[]> {
  const rows = (await tx.query<Balance>(
    `select t.id as leave_type_id, t.name, t.paid, t.days_per_year::float as allowance,
            coalesce((select sum(r.days) from leave_request r where r.staff_id = $1 and r.leave_type_id = t.id and r.status = 'approved' and to_char(r.start_date, 'YYYY') = $2), 0)::float as approved,
            coalesce((select sum(r.days) from leave_request r where r.staff_id = $1 and r.leave_type_id = t.id and r.status = 'pending' and to_char(r.start_date, 'YYYY') = $2), 0)::float as pending
       from leave_type t order by t.id`, [staffId, year])).rows;
  return rows;
}

export async function requestLeave(entityId: number, staffId: number, typeId: number, start: string, end: string, reason: string, now: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 'Start and end dates are required.';
  if (end < start) return 'The end date is before the start date.';
  if (!reason.trim()) return 'A reason is required.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const days = workingDays(start, end, await closedDates(tx, entityId, start, end));
    if (days === 0) return 'Those dates contain no working days.';
    const s = (await tx.query<{ id: number }>('select id from staff where id = $1 and entity_id = $2 and active', [staffId, entityId])).rows[0];
    if (!s) return 'Staff record not found.';
    const overlap = (await tx.query<{ n: number }>(
      `select count(*) as n from leave_request where staff_id = $1 and status in ('pending', 'approved') and start_date <= $3::date and end_date >= $2::date`, [staffId, start, end])).rows[0].n;
    if (overlap) return 'These dates overlap another leave request.';
    const b = (await leaveBalances(tx, staffId, start.slice(0, 4))).find((x) => x.leave_type_id === typeId);
    if (!b) return 'Choose a type of leave.';
    if (b.allowance > 0 && b.approved + b.pending + days > b.allowance) {
      return `Not enough ${b.name.toLowerCase()} left: ${b.allowance - b.approved - b.pending} of ${b.allowance} days remain, and this request is ${days}.`;
    }
    await tx.query(
      `insert into leave_request (entity_id, staff_id, leave_type_id, start_date, end_date, days, reason, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [entityId, staffId, typeId, start, end, days, reason.trim(), now]);
    await log(tx, 'leave_requested', `staff ${staffId}`, `${start} to ${end}`);
    return null;
  });
}

/** Approve or reject. Nobody decides their own request (spec section 5: no self-approval). */
export async function decideLeave(entityId: number, requestId: number, approve: boolean, deciderStaffId: number | null, deciderName: string, now: string): Promise<string | null> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const r = (await tx.query<{ staff_id: number; status: string }>('select staff_id, status from leave_request where id = $1 and entity_id = $2', [requestId, entityId])).rows[0];
    if (!r || r.status !== 'pending') return 'That request is no longer pending.';
    if (deciderStaffId !== null && r.staff_id === deciderStaffId) return 'You cannot decide your own leave request.';
    await tx.query('update leave_request set status = $2, decided_by = $3, decided_at = $4 where id = $1', [requestId, approve ? 'approved' : 'rejected', deciderName, now]);
    await log(tx, approve ? 'leave_approved' : 'leave_rejected', `request ${requestId}`, deciderName);
    return null;
  });
}

export async function cancelLeave(staffId: number, requestId: number): Promise<void> {
  const db = await getDb();
  await db.query("update leave_request set status = 'cancelled' where id = $1 and staff_id = $2 and status = 'pending'", [requestId, staffId]);
}

/** Register a staff member to teach clubs, so they can be chosen for a time slot and earn club pay. */
export async function registerAsInstructor(entityId: number, staffId: number, ratePerSession: number): Promise<string | null> {
  if (!(ratePerSession > 0)) return 'A pay rate per session is required.';
  const db = await getDb();
  return db.transaction(async (tx) => {
    const s = (await tx.query<{ name: string; phone: string | null }>('select name, phone from staff where id = $1 and entity_id = $2 and active', [staffId, entityId])).rows[0];
    if (!s) return 'Staff record not found.';
    const existing = (await tx.query<{ id: number }>('select id from instructor where staff_id = $1', [staffId])).rows[0];
    if (existing) {
      await tx.query('update instructor set rate_per_session = $2, active = true where id = $1', [existing.id, ratePerSession]);
    } else {
      await tx.query("insert into instructor (entity_id, name, kind, phone, rate_per_session, staff_id) values ($1, $2, 'staff', $3, $4, $5)", [entityId, s.name, s.phone, ratePerSession, staffId]);
    }
    await log(tx, 'staff_registered_as_instructor', `staff ${staffId}`);
    return null;
  });
}

export type PayrollRow = {
  id: number; code: string; name: string; position: string; scheme: string; base: number;
  club_sessions: number; club_pay: number; unpaid_days: number; deduction: number; total: number;
};

/**
 * The monthly input sheet for the accountant (spec D4): base, club pay and unpaid-leave deduction.
 * The system calculates no tax, social security or welfare-fund contribution.
 */
export async function payrollInput(entityId: number, month: string): Promise<PayrollRow[]> {
  const db = await getDb();
  const staff = (await db.query<{ id: number; code: string; name: string; position: string; scheme: string; base: number; club_sessions: number; club_pay: number }>(
    `select s.id, s.code, s.name, s.position, s.contribution_scheme as scheme, s.base_salary as base,
            coalesce(c.sessions, 0) as club_sessions, coalesce(c.pay, 0)::bigint as club_pay
       from staff s
       left join lateral (
         select count(*) as sessions, sum(i.rate_per_session) as pay
           from club_session x join instructor i on i.id = x.instructor_id
          where i.staff_id = s.id and x.status = 'held' and x.instructor_present and to_char(x.session_date, 'YYYY-MM') = $2) c on true
      where s.entity_id = $1 and s.active order by s.code`, [entityId, month])).rows;
  const unpaid = (await db.query<{ staff_id: number; start_date: string; end_date: string }>(
    `select r.staff_id, r.start_date, r.end_date from leave_request r join leave_type t on t.id = r.leave_type_id
      where r.entity_id = $1 and r.status = 'approved' and not t.paid`, [entityId])).rows;
  const closed = await closedDates(db, entityId, `${month}-01`, lastDayOfMonth(month));
  const divisor = (await rulesFor(db, entityId)).unpaidLeaveDivisor;
  return staff.map((s) => {
    const days = unpaid.filter((u) => u.staff_id === s.id).reduce((n, u) => n + workingDaysInMonth(u.start_date, u.end_date, month, closed), 0);
    const deduction = unpaidDeduction(s.base, days, divisor);
    return { ...s, unpaid_days: days, deduction, total: s.base + s.club_pay - deduction };
  });
}
