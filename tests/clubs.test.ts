import { describe, expect, it } from 'vitest';
import { clubFee, overlaps, sessionDates } from '../lib/club-rules';

describe('time clash', () => {
  it('sees overlapping ranges as a clash', () => {
    expect(overlaps('15:30', '16:30', '16:00', '17:00')).toBe(true);
    expect(overlaps('15:30', '16:30', '15:30', '16:15')).toBe(true);
  });
  it('lets one slot start as another ends', () => {
    expect(overlaps('15:30', '16:30', '16:30', '17:30')).toBe(false);
  });
});

describe('session dates', () => {
  it('lists every Monday when the term starts on a Monday', () => {
    const d = sessionDates('2027-05-17', '2027-10-08', 1);
    expect(d[0]).toBe('2027-05-17');
    expect(d).toHaveLength(21);
    expect(d[d.length - 1]).toBe('2027-10-04');
  });
  it('starts on the first matching weekday after term start', () => {
    expect(sessionDates('2027-05-17', '2027-10-08', 3)[0]).toBe('2027-05-19');
    expect(sessionDates('2027-05-17', '2027-10-08', 5).slice(-1)[0]).toBe('2027-10-08');
  });
});

describe('club fee', () => {
  it('is the full fee for a child there from the first session', () => {
    expect(clubFee(4_500_00, 21, 21)).toBe(4_500_00);
  });
  it('is pro rata by sessions left, rounded to THB 100', () => {
    expect(clubFee(4_500_00, 14, 21)).toBe(3_000_00);
    expect(clubFee(4_800_00, 10, 21)).toBe(2_300_00); // 2,285.71
  });
  it('is zero when no sessions are left', () => {
    expect(clubFee(4_500_00, 0, 21)).toBe(0);
  });
});
