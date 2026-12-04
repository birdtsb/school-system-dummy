import type { ReactNode } from 'react';
import Link from 'next/link';
import './globals.css';
import { setEntity, setYear } from './actions';
import { logoutAction } from './auth-actions';
import { appsFor, can, ROLE_LABEL } from '@/lib/apps';
import { currentUser } from '@/lib/auth';
import { currentEntity, currentYear, demoToday, entities, years } from '@/lib/context';
import { SideNav, type NavGroup } from '@/components/SideNav';

export const metadata = { title: 'School system (dummy)' };
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  const [all, entity, today] = await Promise.all([entities(), currentEntity(), demoToday()]);
  const [allYears, year] = await Promise.all([years(), currentYear()]);
  const apps = user ? appsFor(user.role) : [];
  const groups: NavGroup[] = [...new Set(apps.map((a) => a.group))].map((g) => ({ name: g, apps: apps.filter((a) => a.group === g).map((a) => ({ href: a.href, name: a.name })) }));

  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/" className="brand">
            School system <span className="tag">dummy data</span>
          </Link>
          {user && can(user.role, 'search') && (
            <form action="/search" className="search">
              <input type="search" name="q" placeholder="Search children, parents, invoices, staff…" aria-label="Search" />
            </form>
          )}
          <div className="ctx">
            <span className="muted">Today is {today}</span>
            {user && user.role !== 'parent' && user.role !== 'instructor' && allYears.length > 1 ? (
              <form action={setYear} className="entity">
                {allYears.map((y) => (
                  <button key={y.id} name="year" value={y.id} className={y.id === year.id ? 'on' : ''}>{y.name}</button>
                ))}
              </form>
            ) : <span className="muted">{year.name}</span>}
            {user && user.entity_id === null ? (
              <form action={setEntity} className="entity">
                {all.map((e) => (
                  <button key={e.id} name="entity" value={e.id} className={e.id === entity.id ? 'on' : ''}>School {e.code}</button>
                ))}
              </form>
            ) : user ? <span className="pill info">School {entity.code}</span> : null}
            {user && (
              <form action={logoutAction} className="who">
                <span><strong>{user.display_name}</strong> <span className="muted">· {ROLE_LABEL[user.role]}</span></span>
                <button className="btn small ghost">Sign out</button>
              </form>
            )}
          </div>
        </header>
        <div className={user ? 'shell' : ''}>
          {user && <SideNav groups={groups} />}
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
