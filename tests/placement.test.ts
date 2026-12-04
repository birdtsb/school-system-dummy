import { describe, expect, it } from 'vitest';
import { ageOn, levelCodeForDob } from '../lib/placement';

describe('age on the cut-off date', () => {
  it('counts whole years, birthday inclusive', () => {
    expect(ageOn('2024-05-16', '2027-05-16')).toBe(3);
    expect(ageOn('2024-05-17', '2027-05-16')).toBe(2);
    expect(ageOn('2023-12-31', '2027-05-16')).toBe(3);
  });
});

describe('level by age', () => {
  it('maps ages 2 to 5 onto Nursery to K3', () => {
    expect(levelCodeForDob('2024-09-01')).toBe('N');
    expect(levelCodeForDob('2023-09-01')).toBe('K1');
    expect(levelCodeForDob('2022-09-01')).toBe('K2');
    expect(levelCodeForDob('2021-09-01')).toBe('K3');
  });
  it('puts a child who turns 3 on the cut-off day into K1, and one a day younger into Nursery', () => {
    expect(levelCodeForDob('2024-05-16')).toBe('K1');
    expect(levelCodeForDob('2024-05-17')).toBe('N');
  });
  it('returns nothing for a child too young or too old', () => {
    expect(levelCodeForDob('2026-01-01')).toBeNull();
    expect(levelCodeForDob('2019-01-01')).toBeNull();
  });
});

import { defaultProgression } from '../lib/placement';

describe('default year-end progression', () => {
  const next = [
    { id: 11, name: 'K1/1', levelSort: 2, free: 20 },
    { id: 12, name: 'K1/2', levelSort: 2, free: 20 },
    { id: 21, name: 'K2/1', levelSort: 3, free: 5 },
  ];
  it('moves a child up one level into the same room number', () => {
    expect(defaultProgression(1, 'N/2', 4, next)).toBe('class:12');
  });
  it('falls back to the emptiest class when the room number does not exist', () => {
    expect(defaultProgression(2, 'K1/2', 4, next)).toBe('class:21');
  });
  it('graduates the top level', () => {
    expect(defaultProgression(4, 'K3/1', 4, next)).toBe('graduate');
  });
});
