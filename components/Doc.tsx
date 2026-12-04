import type { ReactNode } from 'react';
import { bahtText } from '@/lib/bahttext';
import type { School } from '@/lib/documents';
import { fmt } from '@/lib/money';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** 2027-05-03 -> 3 May 2027 */
export const longDate = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** One A4 sheet: the school at the top left, the document's name and number at the top right. */
export function DocSheet({ school, th, en, number, children, breakAfter = false }: { school: School; th: string; en: string; number: string; children: ReactNode; breakAfter?: boolean }) {
  return (
    <article className="doc" style={breakAfter ? { breakAfter: 'page', marginBottom: 24 } : undefined}>
      <div className="doc-head">
        <div>
          <div className="doc-school">{school.name_th}</div>
          <div>{school.name_en}</div>
          {school.address && <div className="small">{school.address}</div>}
          <div className="small">
            {[school.phone && `Tel ${school.phone}`, school.email].filter(Boolean).join(' · ')}
          </div>
          <div className="small">เลขประจำตัวผู้เสียภาษี / Tax ID {school.tax_id}{school.licence_no ? ` · ใบอนุญาตเลขที่ / Licence ${school.licence_no}` : ''}</div>
        </div>
        <div className="doc-title">
          <div className="th">{th}</div>
          <div className="en">{en}</div>
          <div style={{ marginTop: 6 }}><strong>{number}</strong></div>
        </div>
      </div>
      {children}
      <div className="doc-dummy">Dummy document on invented data. The printed copy leaves this line out.</div>
    </article>
  );
}

export function Words({ label, satang }: { label: string; satang: number }) {
  return <div className="doc-words"><span className="muted">{label}:</span> <strong>{bahtText(satang)}</strong> <span className="muted">(THB {fmt(satang)})</span></div>;
}

export function Terms({ title, text }: { title: string; text: string }) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return <div className="doc-terms" />;
  return (
    <div className="doc-terms">
      <strong>{title}</strong>
      {lines.length === 1 ? <div>{lines[0]}</div> : <ol>{lines.map((l, i) => <li key={i}>{l}</li>)}</ol>}
    </div>
  );
}

export function Sign({ label, name }: { label: string; name?: string | null }) {
  return <div className="doc-sign"><div className="line" /><div>{name || ' '}</div><div className="small muted">{label}</div></div>;
}
