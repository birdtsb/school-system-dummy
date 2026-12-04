import { describe, expect, it } from 'vitest';
import { canSetStage, conversionRate, scorePriorities } from '../lib/crm';

describe('lead stages', () => {
  it('lets staff move a lead forward, including skipping a step', () => {
    expect(canSetStage('new', 'contacted')).toBe(true);
    expect(canSetStage('new', 'visit_booked')).toBe(true);
    expect(canSetStage('visit_booked', 'visited')).toBe(true);
  });
  it('does not move a lead backward', () => {
    expect(canSetStage('visited', 'contacted')).toBe(false);
  });
  it('reserves applied and enrolled for the registration flow', () => {
    expect(canSetStage('visited', 'applied')).toBe(false);
    expect(canSetStage('applied', 'enrolled')).toBe(false);
  });
  it('allows any open lead to be lost, and nothing after lost or enrolled', () => {
    expect(canSetStage('new', 'lost')).toBe(true);
    expect(canSetStage('applied', 'lost')).toBe(true);
    expect(canSetStage('lost', 'contacted')).toBe(false);
    expect(canSetStage('enrolled', 'lost')).toBe(false);
  });
});

describe('priority ranking', () => {
  it('scores first choice 3, second 2, third 1, and sorts by score', () => {
    const scored = scorePriorities([
      { code: 'fees', rank: 1 }, { code: 'english', rank: 2 }, { code: 'location', rank: 3 },
      { code: 'english', rank: 1 }, { code: 'fees', rank: 3 },
    ]);
    expect(scored.map((s) => [s.code, s.score])).toEqual([['english', 5], ['fees', 4], ['location', 1]]);
    expect(scored[0]).toMatchObject({ first: 1, mentions: 2 });
  });
});

describe('conversion rate', () => {
  it('counts applied and enrolled over all leads', () => {
    expect(conversionRate({ new: 4, visited: 2, applied: 1, enrolled: 1, lost: 2 })).toBe(20);
  });
  it('is zero with no leads', () => {
    expect(conversionRate({})).toBe(0);
  });
});
