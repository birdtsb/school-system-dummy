import { cookies } from 'next/headers';
import { one, q } from './db';

export type Entity = {
  id: number;
  code: string;
  name_en: string;
  name_th: string;
  tax_id: string;
  biller_id: string;
  bank_account: string;
};

export async function entities(): Promise<Entity[]> {
  return q<Entity>('select * from entity order by id');
}

/**
 * The school being worked on. A user tied to one school always gets that school;
 * the owner, and the public parent form, use the school picker.
 */
export async function currentEntity(): Promise<Entity> {
  const all = await entities();
  const jar = await cookies();
  const token = jar.get('sid')?.value;
  if (token) {
    const fixed = (await q<{ entity_id: number | null }>(
      'select u.entity_id from session s join app_user u on u.id = s.user_id where s.token = $1 and s.expires_at > now()', [token]))[0];
    if (fixed?.entity_id) return all.find((e) => e.id === fixed.entity_id) ?? all[0];
  }
  const id = Number(jar.get('entity')?.value ?? all[0].id);
  return all.find((e) => e.id === id) ?? all[0];
}

/** The demo clock: the date the system believes it is. */
export async function demoToday(): Promise<string> {
  return (await one<{ value: string }>("select value from app_setting where key = 'demo_today'")).value;
}

export type YearRow = { id: number; name: string };

export async function years(): Promise<YearRow[]> {
  return q<YearRow>('select id, name from academic_year order by name');
}

/** The academic year being viewed. Defaults to the earliest year. */
export async function currentYear(): Promise<YearRow> {
  const all = await years();
  const id = Number((await cookies()).get('year')?.value ?? all[0].id);
  return all.find((y) => y.id === id) ?? all[0];
}
