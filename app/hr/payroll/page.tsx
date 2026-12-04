import Link from 'next/link';
import { PrintButton } from '@/components/PrintButton';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { payrollInput } from '@/lib/hr';
import { addDays, fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

export default async function Payroll({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await guard('payroll');
  const entity = await currentEntity();
  const today = await demoToday();
  const { month: monthParam } = await searchParams;
  const month = /^\d{4}-\d{2}$/.test(monthParam ?? '') ? monthParam! : today.slice(0, 7);
  const rows = await payrollInput(entity.id, month);
  const prev = addDays(`${month}-01`, -1).slice(0, 7);
  const next = addDays(`${month}-28`, 7).slice(0, 7);
  const sum = (k: 'base' | 'club_pay' | 'deduction' | 'total') => rows.reduce((s, r) => s + r[k], 0);

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>Payroll input <span className="pill info">{month}</span></h1>
        <div className="row noprint">
          <Link href={`/hr/payroll?month=${prev}`} className="btn small ghost">← {prev}</Link>
          <Link href={`/hr/payroll?month=${next}`} className="btn small ghost">{next} →</Link>
          <PrintButton label="Print the sheet" />
        </div>
      </div>
      <p className="sub">{entity.name_en} · for the accountant, who runs payroll. No tax, social security or welfare-fund amount is calculated here.</p>

      <div className="panel scroll">
        <table>
          <thead>
            <tr><th>Code</th><th>Staff</th><th>Position</th><th>Contribution scheme</th><th className="num">Base</th><th className="num">Club sessions</th><th className="num">Club pay</th><th className="num">Unpaid days</th><th className="num">Deduction</th><th className="num">Input total (THB)</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.code}</td><td>{r.name}</td><td>{r.position}</td><td className="muted">{r.scheme}</td>
                <td className="num">{fmt(r.base)}</td><td className="num">{r.club_sessions || ''}</td><td className="num">{r.club_pay ? fmt(r.club_pay) : ''}</td>
                <td className="num">{r.unpaid_days || ''}</td><td className="num">{r.deduction ? fmt(-r.deduction) : ''}</td><td className="num">{fmt(r.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={4}>{rows.length} staff</td><td className="num">{fmt(sum('base'))}</td><td /><td className="num">{fmt(sum('club_pay'))}</td><td /><td className="num">{fmt(-sum('deduction'))}</td><td className="num">{fmt(sum('total'))}</td></tr>
          </tfoot>
        </table>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Club pay counts sessions this person is recorded as having taught in the month. Unpaid leave deducts one thirtieth of base per working day, which is a placeholder rule.
          External club instructors are not staff and appear under Clubs, Instructor pay.
        </p>
      </div>
    </>
  );
}
