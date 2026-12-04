import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PrintButton } from '@/components/PrintButton';
import { canSeeEntity, guard } from '@/lib/auth';
import { one } from '@/lib/db';

export const dynamic = 'force-dynamic';

type Letter = {
  id: number; entity_id: number; child_id: number; number: string; title: string; addressed_to: string; body: string;
  signatory_name: string; signatory_title: string; issued_on: string; school: string; school_th: string; tax_id: string;
};

export default async function LetterPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await guard('students');
  const { id } = await params;
  const l = await one<Letter>(
    `select l.*, e.name_en as school, e.name_th as school_th, e.tax_id from letter l join entity e on e.id = l.entity_id where l.id = $1`, [Number(id)]);
  if (!l || !canSeeEntity(user, l.entity_id)) notFound();
  const [y, m, d] = l.issued_on.split('-').map(Number);
  const date = `${d} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`;

  return (
    <>
      <div className="row noprint" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
        <Link href={`/children/${l.child_id}`}>← Student record</Link>
        <PrintButton />
      </div>
      <article className="letter">
        <header>
          <div className="letter-school">{l.school}</div>
          <div className="muted">{l.school_th}</div>
        </header>
        <div className="letter-meta"><span>Ref: {l.number}</span><span>{date}</span></div>
        <p>{l.addressed_to}</p>
        <h1>{l.title}</h1>
        {l.body.split('\n\n').map((para, i) => <p key={i} style={{ whiteSpace: 'pre-line' }}>{para}</p>)}
        <div className="letter-sign">
          <div className="letter-line" />
          <div><strong>{l.signatory_name}</strong></div>
          <div>{l.signatory_title}</div>
          <div>{l.school}</div>
        </div>
        <footer className="muted small">Dummy letter on invented data. Issued letters are numbered and kept exactly as issued.</footer>
      </article>
    </>
  );
}
