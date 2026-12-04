import { describe, expect, it } from 'vitest';
import { addMonths, canDecide, requiredRole, splitInstalments } from '../lib/finance-rules';

describe('who must approve', () => {
  it('lets finance approve a small percentage discount, and sends larger ones to a director', () => {
    expect(requiredRole('discount', { percent: 5 })).toBe('finance');
    expect(requiredRole('discount', { percent: 10 })).toBe('director');
    expect(requiredRole('discount', { amount: 1_000_00 })).toBe('director'); // fixed sums always go up
  });
  it('splits credit notes at THB 5,000 and purchases at THB 20,000', () => {
    expect(requiredRole('credit_note', { amount: 5_000_00 })).toBe('finance');
    expect(requiredRole('credit_note', { amount: 5_000_01 })).toBe('director');
    expect(requiredRole('purchase_request', { amount: 20_000_00 })).toBe('director');
    expect(requiredRole('purchase_request', { amount: 25_000_00 })).toBe('owner');
  });
  it('always sends refunds and instalment plans to a director', () => {
    expect(requiredRole('refund', { amount: 100 })).toBe('director');
    expect(requiredRole('instalment_plan', {})).toBe('director');
  });
});

describe('who can decide', () => {
  it('allows the right level and above', () => {
    expect(canDecide('finance', 'finance', false)).toBe(true);
    expect(canDecide('finance', 'director', false)).toBe(false);
    expect(canDecide('director', 'finance', false)).toBe(true);
    expect(canDecide('director', 'owner', false)).toBe(false);
    expect(canDecide('owner', 'owner', false)).toBe(true);
  });
  it('never lets anyone decide their own request, and gives other roles no say', () => {
    expect(canDecide('owner', 'finance', true)).toBe(false);
    expect(canDecide('admin', 'finance', false)).toBe(false);
  });
});

describe('instalments', () => {
  it('moves month by month and respects short months', () => {
    expect(addMonths('2027-05-31', 1)).toBe('2027-06-30');
    expect(addMonths('2027-11-15', 3)).toBe('2028-02-15');
  });
  it('splits into equal parts rounded to THB 100, with the remainder last', () => {
    const plan = splitInstalments(50_000_00, 3, '2027-05-31');
    expect(plan.map((p) => p.amount)).toEqual([16_700_00, 16_700_00, 16_600_00]);
    expect(plan.map((p) => p.due_date)).toEqual(['2027-05-31', '2027-06-30', '2027-07-31']);
    expect(plan.reduce((s, p) => s + p.amount, 0)).toBe(50_000_00);
  });
  it('always adds up to the amount owed', () => {
    for (const [total, n] of [[57_575_00, 4], [3_900_00, 6], [100_00, 3]] as const) {
      expect(splitInstalments(total, n, '2027-06-01').reduce((s, p) => s + p.amount, 0)).toBe(total);
    }
  });
});
