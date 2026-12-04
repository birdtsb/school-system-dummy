import Link from 'next/link';

export type Tab = { key: string; label: string; count?: number | string | null };

/** Tabs that live in the address (?tab=...), so a page can be split into parts and still be linked to. */
export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: Tab[] }) {
  const join = base.includes('?') ? '&' : '?';
  return (
    <div className="tabs noprint" role="tablist">
      {tabs.map((t) => (
        <Link key={t.key} href={`${base}${join}tab=${t.key}`} role="tab" aria-selected={t.key === current} className={t.key === current ? 'on' : ''}>
          {t.label}{t.count ? <span className="count">{t.count}</span> : null}
        </Link>
      ))}
    </div>
  );
}

/** The tab named in the address if it is one of the page's tabs, otherwise the first. */
export function pickTab<T extends string>(asked: string | undefined, keys: readonly T[]): T {
  return (keys as readonly string[]).includes(asked ?? '') ? (asked as T) : keys[0];
}
