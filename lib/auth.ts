// Sessions and access checks. DUMMY-GRADE: enough to show who sees what. The real system adds
// two-factor login for finance and directors, LINE Login for parents, and database row-level security.

import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { can, type AppKey, type Role } from './apps';
import { q } from './db';
import { verifyPassword } from './password';

export type User = {
  id: number; username: string; display_name: string; role: Role;
  entity_id: number | null; staff_id: number | null; instructor_id: number | null; family_id: number | null;
};

const COOKIE = 'sid';
const HOURS = 12;

export async function signIn(username: string, password: string): Promise<boolean> {
  const row = (await q<User & { password_hash: string }>(
    'select * from app_user where username = $1 and active', [username.trim().toLowerCase()]))[0];
  if (!row || !verifyPassword(password, row.password_hash)) return false;
  const token = randomBytes(32).toString('hex');
  await q("insert into session (token, user_id, expires_at) values ($1, $2, now() + ($3 || ' hours')::interval)", [token, row.id, String(HOURS)]);
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: HOURS * 3600 });
  return true;
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await q('delete from session where token = $1', [token]);
  jar.delete(COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  return (await q<User>(
    `select u.id, u.username, u.display_name, u.role, u.entity_id, u.staff_id, u.instructor_id, u.family_id
       from session s join app_user u on u.id = s.user_id
      where s.token = $1 and s.expires_at > now() and u.active`, [token]))[0] ?? null;
}

/** Use at the top of every page and action. Sends the visitor to the login page, or home if the app is not theirs. */
export async function guard(app: AppKey): Promise<User> {
  const user = await currentUser();
  if (!user) redirect('/login');
  if (!can(user.role, app)) redirect('/?denied=1');
  return user;
}

/** Whether this user may see data belonging to an entity. Only the owner spans both schools. */
export function canSeeEntity(user: User, entityId: number): boolean {
  return user.entity_id === null || user.entity_id === entityId;
}
