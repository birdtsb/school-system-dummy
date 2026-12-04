'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export type NavGroup = { name: string; apps: { href: string; name: string }[] };

/** The grouped menu. A sidebar on a wide screen; one scrolling row on a phone. */
export function SideNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  const all = groups.flatMap((g) => g.apps.map((a) => a.href));
  // The longest matching link wins, so /clubs/mine lights "My sessions" and not "Programmes".
  const active = all.filter((h) => (h === '/' ? path === '/' : path === h || path.startsWith(`${h}/`))).sort((a, b) => b.length - a.length)[0];
  return (
    <nav className="side noprint" aria-label="Apps">
      <Link href="/" className={path === '/' ? 'on' : ''}>All apps</Link>
      {groups.map((g) => (
        <div key={g.name} className="side-group">
          <div className="side-head">{g.name}</div>
          {g.apps.map((a) => <Link key={a.href + a.name} href={a.href} className={a.href === active ? 'on' : ''}>{a.name}</Link>)}
        </div>
      ))}
    </nav>
  );
}
