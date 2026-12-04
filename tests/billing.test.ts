import { describe, expect, it } from 'vitest';
import { computeInvoiceLines, invoiceTotal, remainingWeeks, type BillingInput, type PricedItem } from '../lib/billing';

const items: PricedItem[] = [
  { feeItemId: 1, code: 'TUITION', name: 'Tuition', type: 'per_term', proratable: true, declaredCategory: 'tuition', amount: 45_000_00 },
  { feeItemId: 2, code: 'MEALS', name: 'Meals', type: 'per_term', proratable: true, declaredCategory: 'other', amount: 9_000_00 },
  { feeItemId: 3, code: 'MATERIALS', name: 'Materials', type: 'per_term', proratable: false, declaredCategory: 'other', amount: 3_500_00 },
  { feeItemId: 4, code: 'ADMISSION', name: 'Admission', type: 'one_off', proratable: false, declaredCategory: 'other', amount: 15_000_00 },
  { feeItemId: 5, code: 'AFTERCARE', name: 'After-school care', type: 'optional', proratable: true, declaredCategory: 'other', amount: 8_000_00 },
];

const base: BillingInput = {
  items, optionalItemIds: [], firstInvoice: false, termStart: '2027-05-17', termWeeks: 20, startDate: '2027-05-17',
  siblingRank: 1, subsidyEligible: false, subsidyAmount: 0,
};

describe('remaining weeks', () => {
  it('is the full term for a child who starts on or before day one', () => {
    expect(remainingWeeks('2027-05-17', 20, '2027-05-17')).toBe(20);
    expect(remainingWeeks('2027-05-17', 20, '2027-04-01')).toBe(20);
  });
  it('drops one week for every full week missed', () => {
    expect(remainingWeeks('2027-05-17', 20, '2027-05-23')).toBe(20);
    expect(remainingWeeks('2027-05-17', 20, '2027-05-24')).toBe(19);
    expect(remainingWeeks('2027-05-17', 20, '2027-06-14')).toBe(16);
  });
  it('never goes below one week', () => {
    expect(remainingWeeks('2027-05-17', 20, '2028-01-01')).toBe(1);
  });
});

describe('invoice lines', () => {
  it('bills must-carry items in full for a returning child', () => {
    const lines = computeInvoiceLines(base);
    expect(lines.map((l) => l.description)).toEqual(['Tuition', 'Meals', 'Materials']);
    expect(invoiceTotal(lines)).toBe(57_500_00);
  });

  it('adds the admission fee only on a new child\'s first invoice', () => {
    expect(invoiceTotal(computeInvoiceLines({ ...base, firstInvoice: true }))).toBe(72_500_00);
  });

  it('adds optional items only when chosen', () => {
    expect(invoiceTotal(computeInvoiceLines({ ...base, optionalItemIds: [5] }))).toBe(65_500_00);
  });

  it('prorates tuition and meals for a late starter, rounded to THB 100, and leaves the rest alone (B3)', () => {
    const lines = computeInvoiceLines({ ...base, firstInvoice: true, startDate: '2027-06-14' }); // 16 of 20 weeks
    const net = Object.fromEntries(lines.map((l) => [l.feeItemId, l.net]));
    expect(net[1]).toBe(36_000_00); // 45,000 x 16/20
    expect(net[2]).toBe(7_200_00); //  9,000 x 16/20
    expect(net[3]).toBe(3_500_00); // materials never prorated
    expect(net[4]).toBe(15_000_00); // admission never prorated
  });

  it('rounds an awkward proration to the nearest THB 100', () => {
    const lines = computeInvoiceLines({ ...base, termWeeks: 19, startDate: '2027-06-07' }); // 16 of 19 weeks
    expect(lines[0].net).toBe(37_900_00); // 45,000 x 16/19 = 37,894.74
  });

  it('gives the second child 5% off tuition only (B4)', () => {
    const lines = computeInvoiceLines({ ...base, siblingRank: 2 });
    expect(lines[0].discount).toBe(2_250_00);
    expect(lines[0].discountReason).toBe('Sibling discount 5%');
    expect(lines[1].discount).toBe(0);
    expect(invoiceTotal(lines)).toBe(55_250_00);
  });

  it('shows the subsidy as its own deduction line (B12)', () => {
    const lines = computeInvoiceLines({ ...base, subsidyEligible: true, subsidyAmount: 7_500_00 });
    const subsidy = lines.find((l) => l.kind === 'subsidy')!;
    expect(subsidy.net).toBe(-7_500_00);
    expect(invoiceTotal(lines)).toBe(50_000_00);
  });

  it('never lets the subsidy exceed net tuition', () => {
    const lines = computeInvoiceLines({ ...base, subsidyEligible: true, subsidyAmount: 99_000_00 });
    expect(lines.find((l) => l.kind === 'subsidy')!.net).toBe(-45_000_00);
  });

  it('keeps every amount in whole satang', () => {
    const lines = computeInvoiceLines({ ...base, siblingRank: 2, termWeeks: 19, startDate: '2027-06-07', subsidyEligible: true, subsidyAmount: 7_500_00 });
    for (const l of lines) expect(Number.isInteger(l.net)).toBe(true);
  });

  it('gives a staff child 30% off tuition, on top of the sibling discount', () => {
    const lines = computeInvoiceLines({ ...base, siblingRank: 2, staffChild: true });
    expect(lines[0].discount).toBe(2_250_00 + 13_500_00);
    expect(lines[0].discountReason).toBe('Sibling discount 5% + Staff child 30%');
  });

  it('applies an approved percentage and a fixed-sum entitlement', () => {
    const pct = computeInvoiceLines({ ...base, extraDiscounts: [{ label: 'Scholarship', percent: 20 }] });
    expect(pct[0].discount).toBe(9_000_00);
    expect(pct[0].discountReason).toBe('Scholarship 20%');
    const fixed = computeInvoiceLines({ ...base, extraDiscounts: [{ label: 'Hardship support', amount: 5_000_00 }] });
    expect(fixed[0].net).toBe(40_000_00);
  });

  it('never discounts more than the tuition charged', () => {
    const lines = computeInvoiceLines({ ...base, staffChild: true, extraDiscounts: [{ label: 'Scholarship', percent: 100 }] });
    expect(lines[0].net).toBe(0);
    expect(lines[1].discount).toBe(0); // meals untouched
  });
});
