import { describe, expect, it } from 'vitest';
import { unpaidDeduction, workingDays, workingDaysInMonth } from '../lib/hr-rules';
import { isWeekend } from '../lib/attendance';

describe('working days', () => {
  it('counts Monday to Friday, both ends included', () => {
    expect(workingDays('2027-04-05', '2027-04-09')).toBe(5); // Mon to Fri
    expect(workingDays('2027-04-08', '2027-04-12')).toBe(3); // Thu, Fri, Mon
  });
  it('is zero for a weekend', () => {
    expect(workingDays('2027-04-10', '2027-04-11')).toBe(0);
  });
});

describe('working days inside a month', () => {
  it('cuts a leave that runs across a month end', () => {
    expect(workingDaysInMonth('2027-04-29', '2027-05-04', '2027-04')).toBe(2); // Thu 29, Fri 30
    expect(workingDaysInMonth('2027-04-29', '2027-05-04', '2027-05')).toBe(2); // Mon 3, Tue 4
  });
  it('is zero for a leave in another month', () => {
    expect(workingDaysInMonth('2027-04-19', '2027-04-21', '2027-06')).toBe(0);
  });
});

describe('unpaid leave deduction', () => {
  it('takes one thirtieth of base per day, to the baht', () => {
    expect(unpaidDeduction(14_000_00, 3)).toBe(1_400_00);
    expect(unpaidDeduction(25_000_00, 1)).toBe(833_00);
  });
});

describe('weekend check', () => {
  it('knows a Saturday from a Monday', () => {
    expect(isWeekend('2027-04-10')).toBe(true);
    expect(isWeekend('2027-04-05')).toBe(false);
  });
});
