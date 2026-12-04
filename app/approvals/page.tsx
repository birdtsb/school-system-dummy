import Link from 'next/link';
import { decideApprovalAction } from '../finance-actions';
import { guard } from '@/lib/auth';
import { currentEntity } from '@/lib/context';
import { q } from '@/lib/db';
import { canDecide, KIND_LABEL, type ApprovalKind, type NeedsRole } from '@/lib/finance-rules';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Row = {
  id: number; kind: ApprovalKind; title: string; amount: number; reason: string; needs_role: NeedsRole; requested_by_id: number | null; requested_by: string;
  requested_at: string; status: string; decided_by: string | null; decided_at: string | null; decision_note: string | null; family_id: number | null; invoice_id: number | null; school: string;
};
const NEEDS: Record<NeedsRole, string> = { finance: 'Finance or above', director: 'Director or above', owner: 'Owner' };

export default async function Approvals({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await guard('approvals');
  const { msg, err } = await searchParams;
  const entity = await currentEntity();
  // The owner decides for both schools from one list; everyone else sees their own school.
  const rows = await q<Row>(
    `select a.*, e.code as school from approval_request a join entity e on e.id = a.entity_id
      where ($1::int is null or a.entity_id = $1) order by (a.status = 'pending') desc, a.id desc limit 80`, [user.entity_id]);
  const pending = rows.filter((r) => r.status === 'pending');
  const mine = pending.filter((r) => canDecide(user.role, r.needs_role, r.requested_by_id === user.id));
  const others = pending.filter((r) => !mine.includes(r));
  const decided = rows.filter((r) => r.status !== 'pending');

  const Subject = ({ r }: { r: Row }) => (
    <>
      <strong>{r.title}</strong>
      <div className="muted small">
        {KIND_LABEL[r.kind]} · asked by {r.requested_by} on {r.requested_at.slice(0, 16)}{user.entity_id === null ? ` · School ${r.school}` : ''}
        {r.invoice_id && <> · <Link href={`/invoices/${r.invoice_id}`}>invoice</Link></>}
        {r.family_id && <> · <Link href={`/families/${r.family_id}`}>family account</Link></>}
      </div>
      <div>Reason: {r.reason}</div>
    </>
  );

  return (
    <>
      <h1>Approvals</h1>
      <p className="sub">{user.entity_id === null ? 'Both schools' : `School ${entity.code}`} · nobody decides their own request</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}

      <div className="panel scroll">
        <h2>For you to decide ({mine.length})</h2>
        {mine.length === 0 ? <p className="muted">Nothing is waiting for you.</p> : (
          <table>
            <thead><tr><th>Request</th><th className="num">Amount (THB)</th><th>Decision</th></tr></thead>
            <tbody>
              {mine.map((r) => (
                <tr key={r.id}>
                  <td><Subject r={r} /></td>
                  <td className="num">{r.amount ? fmt(r.amount) : ''}</td>
                  <td>
                    <form action={decideApprovalAction} className="row">
                      <input type="hidden" name="approvalId" value={r.id} />
                      <input type="text" name="note" className="reason" placeholder="Note (needed to reject)" />
                      <button className="btn small" name="decision" value="approve">Approve</button>
                      <button className="btn small danger" name="decision" value="reject">Reject</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {others.length > 0 && (
        <div className="panel scroll">
          <h2>Waiting for someone else ({others.length})</h2>
          <table>
            <thead><tr><th>Request</th><th className="num">Amount (THB)</th><th>Who decides</th></tr></thead>
            <tbody>
              {others.map((r) => (
                <tr key={r.id}>
                  <td><Subject r={r} /></td><td className="num">{r.amount ? fmt(r.amount) : ''}</td>
                  <td>{r.requested_by_id === user.id ? <span className="pill info">your request</span> : <span className="pill warn">{NEEDS[r.needs_role]}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel scroll">
        <h2>Decided</h2>
        {decided.length === 0 ? <p className="muted">Nothing decided yet.</p> : (
          <table>
            <thead><tr><th>Request</th><th className="num">Amount (THB)</th><th>Outcome</th></tr></thead>
            <tbody>
              {decided.map((r) => (
                <tr key={r.id}>
                  <td><Subject r={r} /></td><td className="num">{r.amount ? fmt(r.amount) : ''}</td>
                  <td>
                    <span className={`pill ${r.status === 'approved' ? 'good' : 'bad'}`}>{r.status} by {r.decided_by}</span>
                    {r.decision_note && <div className="muted small">{r.decision_note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
