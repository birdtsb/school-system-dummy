import { describe, expect, it } from 'vitest';
import { computeInvoiceLines, invoiceTotal, type BillingInput, type PricedItem } from '../lib/billing';
import { clubFee } from '../lib/club-rules';
import { requiredRole } from '../lib/finance-rules';
import { unpaidDeduction } from '../lib/hr-rules';
import { buildRules, canEditProperty, checkValue, DEFAULT_RULES, PROPERTIES } from '../lib/settings';

const prop = (key: string) => PROPERTIES.find((p) => p.key === key)!;

describe('settings as properties', () => {
  it('gives every property a group, a default that passes its own check, and a unique key', () => {
    expect(new Set(PROPERTIES.map((p) => p.key)).size).toBe(PROPERTIES.length);
    for (const p of PROPERTIES) expect(checkValue(p, p.default).error, p.key).toBeUndefined();
  });
  it('turns stored text into rules in the units the code uses', () => {
    const r = buildRules({ 'billing.sibling_discount_pct': '10', 'approvals.director_purchase_limit': '35000', 'people.late_after': '08:15' });
    expect(r.siblingDiscountPct).toBe(10);
    expect(r.directorPurchaseLimit).toBe(35_000_00);
    expect(r.lateAfter).toBe('08:15');
    expect(r.staffChildDiscountPct).toBe(DEFAULT_RULES.staffChildDiscountPct); // untouched ones keep their default
  });
  it('falls back to the default when a stored value is unreadable', () => {
    expect(buildRules({ 'billing.sibling_discount_pct': 'abc' }).siblingDiscountPct).toBe(5);
  });
  it('checks a value against its kind', () => {
    expect(checkValue(prop('billing.sibling_discount_pct'), '150').error).toBeTruthy();
    expect(checkValue(prop('billing.sibling_discount_pct'), '7.5').value).toBe('7.5');
    expect(checkValue(prop('collection.max_instalments'), '2.5').error).toBeTruthy();
    expect(checkValue(prop('collection.max_instalments'), '1').error).toBeTruthy();
    expect(checkValue(prop('people.late_after'), '8am').error).toBeTruthy();
    expect(checkValue(prop('documents.prefix_receipt'), 'rv').error).toBeTruthy();
    expect(checkValue(prop('documents.prefix_receipt'), 'RV').value).toBe('RV');
    expect(checkValue(prop('approvals.finance_credit_note_limit'), '5,000').value).toBe('5000');
  });
  it('lets only the owner change approval limits and numbering', () => {
    expect(canEditProperty('director', prop('approvals.director_purchase_limit'))).toBe(false);
    expect(canEditProperty('owner', prop('approvals.director_purchase_limit'))).toBe(true);
    expect(canEditProperty('director', prop('billing.sibling_discount_pct'))).toBe(true);
    expect(canEditProperty('admin', prop('billing.sibling_discount_pct'))).toBe(false);
    expect(canEditProperty('finance', prop('documents.invoice_terms'))).toBe(false);
  });
});

describe('rules follow the settings', () => {
  const items: PricedItem[] = [
    { feeItemId: 1, code: 'TUITION', name: 'Tuition', type: 'per_term', proratable: true, declaredCategory: 'tuition', amount: 45_000_00 },
    { feeItemId: 2, code: 'MEALS', name: 'Meals and snacks', type: 'per_term', proratable: true, declaredCategory: 'other', amount: 9_000_00 },
  ];
  const base: BillingInput = {
    items, optionalItemIds: [], firstInvoice: false, termStart: '2027-05-17', termWeeks: 20, startDate: '2027-05-17', siblingRank: 2, subsidyEligible: false, subsidyAmount: 0,
  };
  it('uses the sibling percentage it is given', () => {
    expect(invoiceTotal(computeInvoiceLines(base))).toBe(54_000_00 - 2_250_00);
    expect(invoiceTotal(computeInvoiceLines({ ...base, rules: { siblingDiscountPct: 10 } }))).toBe(54_000_00 - 4_500_00);
    expect(invoiceTotal(computeInvoiceLines({ ...base, rules: { siblingDiscountPct: 0 } }))).toBe(54_000_00);
  });
  it('rounds a part-term fee to the step it is given', () => {
    const late = { ...base, siblingRank: 1, startDate: '2027-06-07' }; // 17 of 20 weeks
    expect(computeInvoiceLines(late)[0].gross).toBe(38_300_00); // 38,250 to the nearest 100
    expect(computeInvoiceLines({ ...late, rules: { prorationRounding: 1_00 } })[0].gross).toBe(38_250_00);
  });
  it('adds level, class and child charges as they stand, and leaves excluded items off', () => {
    const lines = computeInvoiceLines({
      ...base, siblingRank: 1, excludedItemIds: [2],
      extraCharges: [{ description: 'Graduation gown', amount: 1_200_00 }, { description: 'Uniform allowance', amount: -500_00 }],
    });
    expect(lines.map((l) => l.description)).toEqual(['Tuition', 'Graduation gown', 'Uniform allowance']);
    expect(invoiceTotal(lines)).toBe(45_000_00 + 1_200_00 - 500_00);
  });
  it('does not discount or prorate an extra charge', () => {
    const lines = computeInvoiceLines({ ...base, startDate: '2027-06-07', extraCharges: [{ description: 'Swimming kit', amount: 450_00 }] });
    const kit = lines.find((l) => l.description === 'Swimming kit')!;
    expect(kit.net).toBe(450_00);
    expect(kit.discount).toBe(0);
  });
  it('moves the approval thresholds', () => {
    const limits = { financeDiscountPct: 10, financeCreditNoteLimit: 500_00, directorPurchaseLimit: 50_000_00 };
    expect(requiredRole('discount', { percent: 10 }, limits)).toBe('finance');
    expect(requiredRole('credit_note', { amount: 501_00 }, limits)).toBe('director');
    expect(requiredRole('purchase_request', { amount: 45_000_00 }, limits)).toBe('director');
    expect(requiredRole('purchase_request', { amount: 45_000_00 })).toBe('owner');
  });
  it('uses the divisor and rounding it is given', () => {
    expect(unpaidDeduction(26_000_00, 1, 26)).toBe(1_000_00);
    expect(clubFee(4_800_00, 10, 21, 1_00)).toBe(2_286_00);
  });
});
