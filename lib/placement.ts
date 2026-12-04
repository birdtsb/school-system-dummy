// Level by age cut-off (spec section 9, class placement).
// DUMMY RULE: age in whole years on 16 May of the academic year decides the level.

export const AGE_CUTOFF = '2027-05-16';

/** The cut-off that applies to a start date: 16 May of the academic year the child starts in. */
export function cutoffFor(startDate: string): string {
  const year = Number(startDate.slice(0, 4));
  return startDate >= `${year}-05-01` ? `${year}-05-16` : `${year - 1}-05-16`;
}

export function ageOn(dob: string, onDate: string): number {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = onDate.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

export type LevelCode = 'N' | 'K1' | 'K2' | 'K3';

/** Returns null when the child is too young or too old for any level. */
export function levelCodeForDob(dob: string, cutoff: string = AGE_CUTOFF): LevelCode | null {
  const age = ageOn(dob, cutoff);
  if (age < 2 || age > 6) return null;
  if (age === 2) return 'N';
  if (age === 3) return 'K1';
  if (age === 4) return 'K2';
  return 'K3';
}

// ---------------------------------------------------------------- progression

export type ClassOption = { id: number; name: string; levelSort: number; free: number };

/**
 * Default year-end decision for a child (DUMMY RULE): move up one level into the class with the
 * same room number, or the emptiest class at that level; the top level graduates.
 */
export function defaultProgression(currentLevelSort: number, currentClassName: string, topLevelSort: number, nextYearClasses: ClassOption[]): string {
  if (currentLevelSort >= topLevelSort) return 'graduate';
  const room = currentClassName.split('/')[1];
  const candidates = nextYearClasses.filter((c) => c.levelSort === currentLevelSort + 1);
  const sameRoom = candidates.find((c) => c.name.split('/')[1] === room);
  const target = sameRoom ?? [...candidates].sort((a, b) => b.free - a.free)[0];
  return target ? `class:${target.id}` : 'leave';
}
