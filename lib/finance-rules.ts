// Approval and instalment rules as pure functions.
// DUMMY THRESHOLDS: the school sets its own (spec O4).

import type { Role } from './apps';
import { roundTo } from './money';

export type ApprovalKind = 'discount' | 'credit_note' | 'refund' | 'instalment_plan' | 'purchase_request';
export type NeedsRole = 'finance' | 'director' | 'owner';

export const KIND_LABEL: Record<ApprovalKind, string> = {
  discount: 'Discount', credit_note: 'Credit note', refund: 'Refund', instalment_plan: 'Instalment plan', purchase_request: 'Purchase request',
};

export const FINANCE_DISCOUNT_PCT = 5; // finance may approve a discount up to this share of tuition
export const FINANCE_CREDIT_NOTE_LIMIT = 5_000_00; // finance may approve a credit note up to THB 5,000
export const DIRECTOR_PURCHASE_LIMIT = 20_000_00; // a director may approve a purchase up to THB 20,000
export const PETTY_CASH_NO_REQUEST_LIMIT = 1_000_00; // petty cash under this needs no purchase request

/** The approval limits a school can change (see lib/settings.ts). */
export type ApprovalLimits = { financeDiscountPct: number; financeCreditNoteLimit: number; directorPurchaseLimit: number };
const DEFAULT_LIMITS: ApprovalLimits = { financeDiscountPct: FINANCE_DISCOUNT_PCT, financeCreditNoteLimit: FINANCE_CREDIT_NOTE_LIMIT, directorPurchaseLimit: DIRECTOR_PURCHASE_LIMIT };

/** Who must approve. Anything that pays money out, or spreads a debt, goes to a director at least. */
export function requiredRole(kind: ApprovalKind, facts: { percent?: number | null; amount?: number }, limits: ApprovalLimits = DEFAULT_LIMITS): NeedsRole {
  switch (kind) {
    case 'discount': return facts.percent && facts.percent <= limits.financeDiscountPct ? 'finance' : 'director';
    case 'credit_note': return (facts.amount ?? 0) <= limits.financeCreditNoteLimit ? 'finance' : 'director';
    case 'purchase_request': return (facts.amount ?? 0) <= limits.directorPurchaseLimit ? 'director' : 'owner';
    default: return 'director';
  }
}

const RANK: Record<string, number> = { finance: 1, director: 2, owner: 3 };

/** A person can decide a request at or below their level, and never their own. */
export function canDecide(role: Role, needs: NeedsRole, isOwnRequest: boolean): boolean {
  if (isOwnRequest) return false;
  return (RANK[role] ?? 0) >= RANK[needs];
}

/** The same day of the month, n months later, pulled back to the month's last day when needed. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Equal monthly instalments rounded to THB 100, with the last one taking the remainder. */
export function splitInstalments(total: number, count: number, firstDue: string): { seq: number; due_date: string; amount: number }[] {
  const each = roundTo(total / count, 100_00);
  const out = [];
  let left = total;
  for (let i = 0; i < count; i++) {
    const amount = i === count - 1 ? left : Math.min(each, left);
    out.push({ seq: i + 1, due_date: addMonths(firstDue, i), amount });
    left -= amount;
  }
  return out.filter((x) => x.amount > 0);
}
