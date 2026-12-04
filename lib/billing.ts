// Billing rules as code (spec principle 7: prices are data, rules are code).
// Pure functions: no database access, so every rule is unit-tested.
//
// DUMMY RULES. The percentages and rounding below are placeholders until the
// school writes its fee rules down in Phase 0.

import { daysBetween, roundTo } from './money';

export type PricedItem = {
  feeItemId: number;
  code: string;
  name: string;
  type: 'per_term' | 'one_off' | 'optional';
  proratable: boolean;
  declaredCategory: 'tuition' | 'other';
  amount: number; // satang, full-term price for this entity, year and level
};

export type BillingInput = {
  items: PricedItem[];
  optionalItemIds: number[]; // optional items this family chose
  firstInvoice: boolean; // true when the child is new and has never been invoiced
  termStart: string; // ISO date
  termWeeks: number;
  startDate: string; // enrolment start, ISO date
  siblingRank: number; // 1 = first child in the family, 2 = second, ...
  subsidyEligible: boolean;
  subsidyAmount: number; // satang per term
  staffChild?: boolean; // a child of a member of staff
  extraDiscounts?: ExtraDiscount[]; // approved entitlements: scholarship, hardship, other
};

/** An approved discount on tuition: a percentage of it, or a fixed sum per term. */
export type ExtraDiscount = { label: string; percent?: number | null; amount?: number | null };

export type Line = {
  feeItemId: number | null;
  kind: 'fee' | 'subsidy';
  description: string;
  unitPrice: number;
  prorationNum: number;
  prorationDen: number;
  gross: number;
  discount: number;
  discountReason: string | null;
  net: number;
};

export const PRORATION_ROUNDING = 100_00; // nearest THB 100 (spec O3)
export const SIBLING_DISCOUNT_PCT = 5; // placeholder rule (spec B4)
export const STAFF_CHILD_DISCOUNT_PCT = 30; // placeholder rule (spec B4)

/** Teaching weeks left in the term for a child starting on `startDate` (spec B3). */
export function remainingWeeks(termStart: string, termWeeks: number, startDate: string): number {
  const late = daysBetween(termStart, startDate);
  if (late <= 0) return termWeeks;
  const missed = Math.floor(late / 7);
  return Math.max(1, termWeeks - missed);
}

export function computeInvoiceLines(input: BillingInput): Line[] {
  const weeks = remainingWeeks(input.termStart, input.termWeeks, input.startDate);
  const lines: Line[] = [];

  for (const item of input.items) {
    if (item.type === 'optional' && !input.optionalItemIds.includes(item.feeItemId)) continue;
    if (item.type === 'one_off' && !input.firstInvoice) continue;

    // B3: only proratable items are prorated; one-off items never are.
    const prorate = item.proratable && item.type !== 'one_off' && weeks < input.termWeeks;
    const gross = prorate
      ? roundTo((item.amount * weeks) / input.termWeeks, PRORATION_ROUNDING)
      : item.amount;

    // B4: discounts on tuition. Rule-based ones (sibling, staff child) apply by themselves;
    // approved entitlements follow. Each is worked out on the charged tuition, and together
    // they can never exceed it.
    let discount = 0;
    const reasons: string[] = [];
    if (item.declaredCategory === 'tuition') {
      const add = (amount: number, label: string) => {
        const room = gross - discount;
        const take = Math.min(room, Math.max(0, amount));
        if (take > 0) { discount += take; reasons.push(label); }
      };
      if (input.siblingRank >= 2) add(roundTo((gross * SIBLING_DISCOUNT_PCT) / 100, 100), `Sibling discount ${SIBLING_DISCOUNT_PCT}%`);
      if (input.staffChild) add(roundTo((gross * STAFF_CHILD_DISCOUNT_PCT) / 100, 100), `Staff child ${STAFF_CHILD_DISCOUNT_PCT}%`);
      for (const d of input.extraDiscounts ?? []) {
        if (d.percent) add(roundTo((gross * d.percent) / 100, 100), `${d.label} ${d.percent}%`);
        else if (d.amount) add(d.amount, d.label);
      }
    }
    const discountReason = reasons.length ? reasons.join(' + ') : null;

    lines.push({
      feeItemId: item.feeItemId,
      kind: 'fee',
      description: prorate ? `${item.name} (${weeks} of ${input.termWeeks} weeks)` : item.name,
      unitPrice: item.amount,
      prorationNum: prorate ? weeks : 1,
      prorationDen: prorate ? input.termWeeks : 1,
      gross,
      discount,
      discountReason,
      net: gross - discount,
    });
  }

  // B12: government subsidy shown as a separate deduction, never more than net tuition.
  if (input.subsidyEligible && input.subsidyAmount > 0) {
    const tuitionNet = lines
      .filter((l) => input.items.find((i) => i.feeItemId === l.feeItemId)?.declaredCategory === 'tuition')
      .reduce((s, l) => s + l.net, 0);
    const subsidy = Math.min(input.subsidyAmount, tuitionNet);
    if (subsidy > 0) {
      lines.push({
        feeItemId: null,
        kind: 'subsidy',
        description: 'Government subsidy (OPEC)',
        unitPrice: -subsidy,
        prorationNum: 1,
        prorationDen: 1,
        gross: -subsidy,
        discount: 0,
        discountReason: null,
        net: -subsidy,
      });
    }
  }

  return lines;
}

export function invoiceTotal(lines: Line[]): number {
  return lines.reduce((s, l) => s + l.net, 0);
}
