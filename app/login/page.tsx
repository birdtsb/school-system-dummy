import { redirect } from 'next/navigation';
import { loginAction } from '../auth-actions';
import { ROLE_LABEL, type Role } from '@/lib/apps';
import { currentUser } from '@/lib/auth';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Login({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const { err } = await searchParams;
  if (await currentUser()) redirect('/');
  const accounts = await q<{ username: string; display_name: string; role: Role; school: string | null }>(
    `select u.username, u.display_name, u.role, e.code as school from app_user u left join entity e on e.id = u.entity_id
      where u.active order by u.entity_id nulls first, u.id`);

  return (
    <div className="login">
      <h1>Sign in</h1>
      <p className="sub">School system · dummy data</p>
      {err && <div className="err">That username and password do not match.</div>}
      <form action={loginAction} className="form">
        <fieldset>
          <label>Username<input type="text" name="username" autoComplete="username" required /></label>
          <label style={{ marginTop: 10 }}>Password<input type="password" name="password" autoComplete="current-password" required /></label>
          <div style={{ marginTop: 14 }}><button className="btn">Sign in</button></div>
        </fieldset>
      </form>

      <div className="panel" style={{ marginTop: 20 }}>
        <h2>Dummy accounts</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          Every account uses the password <strong>demo1234</strong>. Each role sees a different set of apps. This list exists only in the dummy.
        </p>
        <table>
          <thead><tr><th>Role</th><th>Person</th><th>School</th><th /></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.username}>
                <td>{ROLE_LABEL[a.role]}</td>
                <td>{a.display_name} <span className="muted small">{a.username}</span></td>
                <td>{a.school ? `School ${a.school}` : 'Both'}</td>
                <td>
                  <form action={loginAction}>
                    <input type="hidden" name="username" value={a.username} />
                    <input type="hidden" name="password" value="demo1234" />
                    <button className="btn small ghost">Sign in as</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
